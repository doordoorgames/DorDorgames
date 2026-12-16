import { Router } from "express";
import { db, pool } from "@workspace/db";
import { roomsTable, playersTable, categoriesTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import {
  CreateRoomBody,
  GetRoomParams,
  JoinRoomParams,
  JoinRoomBody,
} from "@workspace/forehead-api-zod";
import { requireHostIdentity } from "../../../lib/auth.js";
import { setRoomOwner } from "../lib/seen-entries";
import { ensureHostSession } from "../../../lib/host-access.js";

const router = Router();

function generateRoomCode(): string {
  return String(Math.floor(10000 + Math.random() * 90000));
}

async function getRoomWithPlayers(roomId: number) {
  const room = await db.query.roomsTable.findFirst({
    where: eq(roomsTable.id, roomId),
  });
  if (!room) return null;
  const players = await db.select().from(playersTable).where(eq(playersTable.roomId, roomId));
  let categoryName: string | null = null;
  if (room.categoryId) {
    const cat = await db.query.categoriesTable.findFirst({ where: eq(categoriesTable.id, room.categoryId) });
    categoryName = cat?.name ?? null;
  }
  return {
    id: room.id,
    code: room.code,
    status: room.status,
    mode: room.mode,
    categoryId: room.categoryId ?? null,
    categoryName,
    turnDuration: room.turnDuration,
    roundCount: room.roundCount,
    accessEndsAt: room.accessEndsAt?.toISOString() ?? null,
    players: players.map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      score: p.score,
      connected: p.connected,
    })),
    createdAt: room.createdAt.toISOString(),
  };
}

// POST /api/rooms

router.post("/rooms/:code/token-ticket", requireHostIdentity, async (req, res) => {
  if (process.env.TOKEN_PACKS_ENABLED !== "true") return void res.sendStatus(404);
  const { action, confirmedCount } = req.body ?? {};
  const result = await pool.query(
    `SELECT r.id,r.mode,w.balance,coalesce((SELECT max(play_number) FROM public.token_plays
       WHERE host_id=b.owner_id AND game=r.mode),0) AS played
     FROM forehead.rooms r JOIN public.word_token_rooms b ON b.room_id=r.id
     JOIN public.token_wallets w ON w.host_id=b.owner_id
     WHERE r.code=$1 AND b.owner_id=$2`, [req.params.code, req.hostAccount!.id]);
  const room = result.rows[0];
  if (!room) return void res.sendStatus(403);
  const allowed = room.mode === "charades" ? ["charadesStart","charadesNext"] : room.mode === "character" ? ["gtcStart","gtcNextCharacter"] :
    ["startGame","newWord","nextRound","regenPlayerWord"];
  if (!allowed.includes(action)) return void res.sendStatus(400);
  if (confirmedCount !== undefined && confirmedCount !== room.played) return void res.sendStatus(409);
  const units = room.mode === "charades" ? 10 : room.mode === "character" ? 4 : 2;
  if (room.played % units === 0) {
    if (!room.balance) return void res.sendStatus(402);
    if (confirmedCount !== room.played) {
      res.json({ confirm: room.played, units });
      return;
    }
  }
  const issued = await pool.query(
    `UPDATE public.word_token_rooms SET ticket=gen_random_uuid(), action=$2, expected=$3,
       expires_at=now()+interval '30 seconds' WHERE room_id=$1 AND owner_id=$4 RETURNING ticket`,
    [room.id, action, room.played, req.hostAccount!.id]);
  res.set("Cache-Control","no-store").json(issued.rows[0]);
});

router.post("/rooms", requireHostIdentity, async (req, res) => {
  const body = CreateRoomBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }

  const activeHost = await ensureHostSession(req.hostAccount!);
  const mode = body.data.mode ?? 'forehead';
  const tokenRoom = !activeHost && process.env.TOKEN_PACKS_ENABLED === "true" &&
    (mode === 'charades' || mode === 'forehead' || mode === 'character');
  if (tokenRoom) {
    const wallet = await pool.query(
      `SELECT balance,coalesce((SELECT max(play_number) FROM public.token_plays WHERE host_id=$1 AND game=$2),0) AS played
       FROM public.token_wallets WHERE host_id=$1`, [req.hostAccount!.id, mode]);
    const row = wallet.rows[0];
    if (!row || (!row.balance && row.played % (mode === "charades" ? 10 : mode === "character" ? 4 : 2) === 0)) {
      res.status(402).json({error:"No tokens remaining"});
      return;
    }
  }
  if (!activeHost && !tokenRoom) {
    res.status(403).json({ error: "No hosting time remaining. Please purchase more time." });
    return;
  }

  let code = generateRoomCode();
  // Ensure unique code
  let existing = await db.query.roomsTable.findFirst({ where: eq(roomsTable.code, code) });
  while (existing) {
    code = generateRoomCode();
    existing = await db.query.roomsTable.findFirst({ where: eq(roomsTable.code, code) });
  }

  const lang = body.data.lang ?? 'en';
  const {room, player} = await db.transaction(async tx => {
    const [room] = await tx.insert(roomsTable).values({
      code,
      mode,
      lang,
      categoryId: body.data.categoryId ?? null,
      fullAccess: true,
      permanentTestAccess: activeHost?.permanentTestAccess === true,
      accessEndsAt: !activeHost || activeHost.permanentTestAccess ? null : new Date(activeHost.activeSessionEndsAt!),
      turnDuration: body.data.turnDuration ?? 60,
      roundCount: body.data.roundCount ?? 1,
    }).returning();

    const [player] = await tx.insert(playersTable).values({
      roomId: room.id,
      name: body.data.hostName,
      isHost: true,
      score: 0,
      connected: true,
    }).returning();

    if (tokenRoom) await tx.execute(sql`INSERT INTO public.word_token_rooms(room_id,owner_id) VALUES (${room.id},${req.hostAccount!.id})`);
    return {room, player};
  });
  setRoomOwner(room.code, req.hostAccount!.id);
  const result = await getRoomWithPlayers(room.id);
  res.status(201).json({ ...result, tokenRoom, hostPlayerId: player.id });
});

// GET /api/rooms/:code
router.get("/rooms/:code", async (req, res) => {
  const params = GetRoomParams.safeParse({ code: req.params.code });
  if (!params.success) {
    res.status(400).json({ error: "Invalid params" });
    return;
  }
  const room = await db.query.roomsTable.findFirst({ where: eq(roomsTable.code, params.data.code) });
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  const result = await getRoomWithPlayers(room.id);
  res.json(result);
});

// POST /api/rooms/:code/join
router.post("/rooms/:code/join", async (req, res) => {
  const params = JoinRoomParams.safeParse({ code: req.params.code });
  const body = JoinRoomBody.safeParse(req.body);
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Invalid request" });
    return;
  }

  const room = await db.query.roomsTable.findFirst({ where: eq(roomsTable.code, params.data.code) });
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  if (room.status !== "waiting") {
    res.status(400).json({ error: "Game already in progress" });
    return;
  }

  // Check duplicate names
  const existing = await db.query.playersTable.findFirst({
    where: and(eq(playersTable.roomId, room.id), eq(playersTable.name, body.data.playerName)),
  });
  if (existing) {
    res.status(400).json({ error: "Name already taken in this room" });
    return;
  }

  const [player] = await db.insert(playersTable).values({
    roomId: room.id,
    name: body.data.playerName,
    isHost: false,
    score: 0,
    connected: true,
  }).returning();

  const result = await getRoomWithPlayers(room.id);
  res.json({
    room: result,
    playerId: player.id,
    playerName: player.name,
  });
});

export default router;

