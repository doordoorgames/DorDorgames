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
import { store, normalizeRoomCode, ROOM_CODE_PATTERN } from "../lib/store.js";
import { requireHostIdentity } from "../lib/auth.js";
import { ensureHostSession } from "../lib/host-access.js";

const router: IRouter = Router();

const CreateRoomBody = z.object({
  gameId: z.string(),
});

function roomWithGame(room: ReturnType<typeof store.rooms.get>) {
  if (!room) return undefined;
  const game = store.games.get(room.activeGameId);
  return { ...room, activeGame: game ?? null };
}

router.get("/rooms", requireHostIdentity, (req, res) => {
  const rooms = store.rooms.list().filter((room) => room.hostPhone === req.hostAccount!.phone).map((r) => {
    const game = store.games.get(r.activeGameId);
    return { ...r, activeGame: game ?? null };
  });
  res.json(rooms);
});

router.post("/rooms", requireHostIdentity, async (req, res) => {
  const bodyResult = CreateRoomBody.safeParse(req.body);
  if (!bodyResult.success) {
    res.status(400).json({ error: "gameId is required" });
    return;
  }
  const { gameId } = bodyResult.data;
  const host = req.hostAccount!;

  const game = store.games.get(gameId);
  if (!game) {
    res.status(404).json({ error: "Game not found" });
    return;
  }

  const activeHost = await ensureHostSession(host);
  if (!activeHost) {
    res.status(403).json({ error: "No hosting time remaining. Please purchase more time." });
    return;
  }

  const room = store.rooms.create(host.phone, gameId, activeHost.permanentTestAccess ? null : activeHost.activeSessionEndsAt!);
  res.status(201).json(roomWithGame(room));
});

router.get("/rooms/:code", (req, res) => {
  const code = normalizeRoomCode(GetRoomParams.parse(req.params).code);
  const room = store.rooms.get(code);
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  res.json(roomWithGame(room));
});

router.delete("/rooms/:code", requireHostIdentity, (req, res) => {
  const code = normalizeRoomCode(CloseRoomParams.parse(req.params).code);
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
  res.status(204).send();
});

router.patch("/rooms/:code/game", requireHostIdentity, (req, res) => {
  const code = normalizeRoomCode(SwitchRoomGameParams.parse(req.params).code);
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
  const updated = store.rooms.update(code, { activeGameId: body.gameId });
  res.json(roomWithGame(updated));
});

router.post("/rooms/:code/join", (req, res) => {
  const code = normalizeRoomCode(JoinRoomParams.parse(req.params).code);
  const body = JoinRoomBody.parse(req.body);
  const room = store.rooms.addGuest(code, body.nickname);
  if (!room && !ROOM_CODE_PATTERN.test(code)) {
    res.status(400).json({ error: "Room code must be 5 digits" });
    return;
  }
  if (!room) {
    res.status(404).json({ error: "Room not found or closed" });
    return;
  }
  res.json(roomWithGame(room));
});

export default router;

