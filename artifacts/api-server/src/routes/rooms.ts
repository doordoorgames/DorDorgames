import { Router, type IRouter } from "express";
import {
  GetRoomParams,
  CloseRoomParams,
  SwitchRoomGameParams,
  SwitchRoomGameBody,
  JoinRoomParams,
  JoinRoomBody,
} from "@workspace/api-zod";
import { z } from "zod";
import { store } from "../lib/store.js";
import { requireHostIdentity } from "../lib/auth.js";
import { ensureHostSession } from "../lib/host-access.js";
import { randomBytes } from "node:crypto";
import { pool } from "@workspace/db";
import type { Room } from "../lib/store.js";

const router: IRouter = Router();

// A room may open before its game is chosen.
const CreateRoomBody = z.object({
  gameId: z.string().optional(),
});

const newKey = () => randomBytes(18).toString("base64url");
const cleanName = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 20).trim() : "";
const sameKey = (key: unknown, expected?: string) => typeof key === "string" && !!expected && key === expected;

// ── Who is on the game's lobby page right now ───────────────────────────────
// Phones check in every couple of seconds. Memory only: it refills by itself.
const HERE_MS = 9_000;
const lastSeen = new Map<string, Map<string, number>>();
const HOST = "\u0000host";

/** Rooms the admin ended on purpose. Their players are sent back; an expired room lets the game finish. */
const ended = new Set<string>();

function checkIn(code: string, who: string, here: boolean) {
  const seen = lastSeen.get(code) ?? new Map<string, number>();
  if (here) seen.set(who, Date.now());
  else seen.delete(who);
  lastSeen.set(code, seen);
}
const isHere = (code: string, who: string) => Date.now() - (lastSeen.get(code)?.get(who) ?? 0) < HERE_MS;

function party(room: Room) {
  return {
    code: room.code,
    gameId: room.activeGameId,
    hostName: room.hostName ?? "",
    hostHere: isHere(room.code, HOST),
    guests: room.guests.map((name) => ({ name, here: isHere(room.code, name) })),
    launch: room.launch ? { gameCode: room.launch.gameCode, at: room.launch.at } : null,
  };
}

/** What anyone with the code may see: no keys and no phone number. */
function roomWithGame(room: Room | undefined) {
  if (!room) return undefined;
  const game = store.games.get(room.activeGameId);
  const { hostKey: _hostKey, guestKeys: _guestKeys, ...rest } = room;
  return { ...rest, hostPhone: "", activeGame: game ?? null };
}
function roomForHost(room: Room) {
  return { ...roomWithGame(room), hostPhone: room.hostPhone, hostKey: room.hostKey };
}

/** Hosts who play on tokens open the room for free; each game takes its own tokens. */
async function hasTokensToPlay(hostId: string) {
  if (process.env.TOKEN_PACKS_ENABLED !== "true") return false;
  const wallet = await pool.query(
    `SELECT w.balance > 0 OR EXISTS (
       SELECT 1 FROM public.token_plays WHERE host_id=$1 GROUP BY game
       HAVING max(play_number) % (CASE WHEN game IN ('charades','tfadhloon') THEN 10 WHEN game='character' THEN 4 ELSE 2 END) <> 0
     ) AS ok FROM public.token_wallets w WHERE w.host_id=$1`, [hostId]);
  return wallet.rows[0]?.ok === true;
}
const TOKEN_ROOM_MS = 12 * 60 * 60 * 1000;

router.get("/rooms", requireHostIdentity, (req, res) => {
  const rooms = store.rooms.list().filter((room) => room.hostPhone === req.hostAccount!.phone).map((room) => {
    if (room.hostKey) return roomForHost(room);
    // Rooms opened before parties could travel get their key on first look.
    return roomForHost(store.rooms.update(room.code, { hostKey: newKey(), hostName: cleanName(req.hostAccount!.fullName) }) ?? room);
  });
  res.set("Cache-Control", "no-store").json(rooms);
});

router.post("/rooms", requireHostIdentity, async (req, res) => {
  const bodyResult = CreateRoomBody.safeParse(req.body);
  if (!bodyResult.success) {
    res.status(400).json({ error: "Invalid game" });
    return;
  }
  const gameId = bodyResult.data.gameId ?? "";
  const host = req.hostAccount!;

  if (gameId && !store.games.get(gameId)) {
    res.status(404).json({ error: "Game not found" });
    return;
  }

  const activeHost = await ensureHostSession(host);
  if (!activeHost && !(await hasTokensToPlay(host.id))) {
    res.status(403).json({ error: "No hosting time remaining. Please purchase more time." });
    return;
  }

  const expiresAt = !activeHost
    ? new Date(Date.now() + TOKEN_ROOM_MS).toISOString()
    : activeHost.permanentTestAccess ? null : activeHost.activeSessionEndsAt!;
  const room = store.rooms.create(host.phone, gameId, expiresAt, cleanName(host.fullName), newKey());
  ended.delete(room.code);
  res.status(201).json(roomForHost(room));
});

router.get("/rooms/:code", (req, res) => {
  const { code } = GetRoomParams.parse(req.params);
  const room = store.rooms.get(code);
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  res.set("Cache-Control", "no-store").json(roomWithGame(room));
});

router.delete("/rooms/:code", requireHostIdentity, (req, res) => {
  const { code } = CloseRoomParams.parse(req.params);
  const room = store.rooms.get(code);
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  if (room.hostPhone !== req.hostAccount!.phone) {
    res.status(403).json({ error: "You do not own this room" });
    return;
  }
  store.rooms.close(code);
  ended.add(code);
  lastSeen.delete(code);
  res.status(204).send();
});

router.patch("/rooms/:code/game", requireHostIdentity, (req, res) => {
  const { code } = SwitchRoomGameParams.parse(req.params);
  const body = SwitchRoomGameBody.parse(req.body);
  const room = store.rooms.get(code);
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  if (room.hostPhone !== req.hostAccount!.phone) {
    res.status(403).json({ error: "You do not own this room" });
    return;
  }
  const game = store.games.get(body.gameId);
  if (!game) {
    res.status(404).json({ error: "Game not found" });
    return;
  }
  const updated = store.rooms.update(code, {
    activeGameId: body.gameId,
    // Another game means everyone comes back here first.
    ...(body.gameId !== room.activeGameId ? { launch: null } : {}),
  });
  res.json(roomForHost(updated ?? room));
});

router.post("/rooms/:code/join", (req, res) => {
  const { code } = JoinRoomParams.parse(req.params);
  const nickname = cleanName(JoinRoomBody.parse(req.body).nickname);
  if (!nickname) {
    res.status(400).json({ error: "Name is required" });
    return;
  }
  const key = typeof req.body.key === "string" && /^[A-Za-z0-9_-]{24}$/.test(req.body.key) ? req.body.key : newKey();
  const room = store.rooms.addGuest(code, nickname, key);
  if (!room) {
    res.status(404).json({ error: "Room not found or closed" });
    return;
  }
  if (room === "taken") {
    res.status(409).json({ error: "NAME_TAKEN" });
    return;
  }
  const saved = room.guests.find((name) => name.toLocaleLowerCase() === nickname.toLocaleLowerCase()) ?? nickname;
  res.set("Cache-Control", "no-store").json({ ...roomWithGame(room), guestName: saved, guestKey: key });
});

// ── The party, as the game sites see it ─────────────────────────────────────

const PartyBody = z.object({ key: z.string().max(64), name: z.string().max(40).optional(), here: z.boolean().optional() });

router.post("/rooms/:code/party", (req, res) => {
  const body = PartyBody.safeParse(req.body);
  const room = store.rooms.get(String(req.params.code));
  if (!room) return void res.status(ended.has(String(req.params.code)) ? 410 : 404).json({ error: "ROOM_CLOSED" });
  if (!body.success) return void res.status(400).json({ error: "INVALID" });
  const { key, name, here } = body.data;
  if (sameKey(key, room.hostKey)) checkIn(room.code, HOST, here === true);
  else if (name && room.guests.includes(name) && sameKey(key, room.guestKeys?.[name])) checkIn(room.code, name, here === true);
  else return void res.status(403).json({ error: "NOT_IN_PARTY" });
  res.set("Cache-Control", "no-store").json(party(room));
});

const LaunchBody = z.object({ key: z.string().max(64), gameCode: z.string().regex(/^\d{5}$/).nullable(), gameId: z.string().max(60).optional() });

router.post("/rooms/:code/launch", (req, res) => {
  const body = LaunchBody.safeParse(req.body);
  const room = store.rooms.get(String(req.params.code));
  if (!room) return void res.status(404).json({ error: "ROOM_CLOSED" });
  if (!body.success) return void res.status(400).json({ error: "INVALID" });
  if (!sameKey(body.data.key, room.hostKey)) return void res.status(403).json({ error: "FORBIDDEN" });
  const { gameCode } = body.data;
  const gameId = body.data.gameId && store.games.get(body.data.gameId) ? body.data.gameId : room.activeGameId;
  if (room.launch?.gameCode !== gameCode) lastSeen.delete(room.code);
  const updated = store.rooms.update(room.code, {
    activeGameId: gameCode ? gameId : room.activeGameId,
    launch: gameCode ? { gameId, gameCode, at: Date.now() } : null,
  });
  res.set("Cache-Control", "no-store").json(party(updated ?? room));
});

router.post("/rooms/:code/kick", (req, res) => {
  const body = PartyBody.safeParse(req.body);
  const room = store.rooms.get(String(req.params.code));
  if (!room) return void res.status(404).json({ error: "ROOM_CLOSED" });
  if (!body.success || !body.data.name) return void res.status(400).json({ error: "INVALID" });
  if (!sameKey(body.data.key, room.hostKey)) return void res.status(403).json({ error: "FORBIDDEN" });
  const updated = store.rooms.removeGuest(room.code, body.data.name);
  checkIn(room.code, body.data.name, false);
  res.set("Cache-Control", "no-store").json(party(updated ?? room));
});

export default router;
