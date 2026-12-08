import { issuePlayerSession, playerSessionSecret } from "../lib/player-session";
import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { db } from "@workspace/db";
import { roomsTable, playersTable, categoriesTable } from "@workspace/db";
import { eq, and, sql } from "drizzle-orm";
import {
  CreateRoomBody,
  GetRoomParams,
  JoinRoomParams,
  JoinRoomBody,
} from "@workspace/forehead-api-zod";
import { requireHostIdentity } from "../../../lib/auth.js";
import { MAX_PAID_SESSION_MINUTES } from "../../../lib/host-access.js";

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
router.post("/rooms", requireHostIdentity, async (req, res) => {
  const body = CreateRoomBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Invalid body" });
    return;
  }

  playerSessionSecret();
  const hostId = req.hostAccount!.id;
  const requestKey = req.get("idempotency-key");
  if (requestKey && !/^[A-Za-z0-9_-]{1,128}$/.test(requestKey)) {
    res.status(400).json({ error: "Invalid room request key" });
    return;
  }
  const signature = createHash("sha256").update(JSON.stringify(body.data)).digest("hex");
  const created = await db.transaction(async (tx) => {
    // Serialize setup and activation for this account within the same database.
    await tx.execute(sql`SELECT id FROM public.hosts WHERE id = ${hostId} FOR UPDATE`);
    if (requestKey) {
      const prior = await tx.execute<{ room_id: number; player_id: number; request_hash: string }>(
        sql`SELECT room_id, player_id, request_hash FROM forehead.room_creation_requests
            WHERE host_id = ${hostId} AND request_key = ${requestKey}`,
      );
      const saved = prior.rows[0];
      if (saved) {
        if (saved.request_hash !== signature) return "conflict" as const;
        const player = await tx.query.playersTable.findFirst({
          where: and(eq(playersTable.id, saved.player_id), eq(playersTable.roomId, saved.room_id)),
        });
        if (!player?.sessionToken) return "revoked" as const;
        return { roomId: saved.room_id, playerId: saved.player_id, generation: player.sessionToken };
      }
    }
    await tx.execute(sql`
      UPDATE public.hosts
      SET remaining_minutes = remaining_minutes - LEAST(remaining_minutes, ${MAX_PAID_SESSION_MINUTES}),
          active_session_ends_at = NOW() + LEAST(remaining_minutes, ${MAX_PAID_SESSION_MINUTES}) * INTERVAL '1 minute',
          full_access = TRUE, updated_at = NOW()
      WHERE id = ${hostId} AND permanent_test_access = FALSE AND remaining_minutes > 0
        AND (active_session_ends_at IS NULL OR active_session_ends_at <= NOW())
    `);
    const access = await tx.execute<{ active_session_ends_at: string | Date | null; permanent_test_access: boolean }>(
      sql`SELECT active_session_ends_at, permanent_test_access FROM public.hosts
          WHERE id = ${hostId} AND (permanent_test_access OR active_session_ends_at > NOW())`,
    );
    const host = access.rows[0];
    if (!host) return null;
    const accessEndsAt = host.permanent_test_access || !host.active_session_ends_at
      ? null
      : new Date(host.active_session_ends_at);

    for (let attempt = 0; attempt < 10; attempt++) {
      const [room] = await tx.insert(roomsTable).values({
        code: generateRoomCode(),
        mode: body.data.mode ?? "forehead",
        lang: body.data.lang ?? "en",
        categoryId: body.data.categoryId ?? null,
        fullAccess: true,
        permanentTestAccess: host.permanent_test_access,
        accessEndsAt,
        turnDuration: body.data.turnDuration ?? 60,
        roundCount: body.data.roundCount ?? 1,
      }).onConflictDoNothing({ target: roomsTable.code }).returning();
      if (!room) continue;
      const generation = randomUUID();
      const [player] = await tx.insert(playersTable).values({
        roomId: room.id,
        name: body.data.hostName,
        isHost: true,
        sessionToken: generation,
        score: 0,
        connected: true,
      }).returning();
      if (requestKey) await tx.execute(sql`
        INSERT INTO forehead.room_creation_requests (host_id, request_key, request_hash, room_id, player_id)
        VALUES (${hostId}, ${requestKey}, ${signature}, ${room.id}, ${player.id})
      `);
      return { roomId: room.id, playerId: player.id, generation };
    }
    throw new Error("Could not reserve a room code");
  });
  if (created === "conflict") {
    res.status(409).json({ error: "Room request changed" });
    return;
  }
  if (created === "revoked") {
    res.status(409).json({ error: "Room session ended" });
    return;
  }
  if (!created) {
    res.status(403).json({ error: "No hosting time remaining. Please purchase more time." });
    return;
  }
  const result = await getRoomWithPlayers(created.roomId);
  if (!result) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  res.set("Cache-Control", "no-store");
  res.status(201).json({ ...result, hostPlayerId: created.playerId, playerSession: issuePlayerSession(result.code, created.playerId, created.generation) });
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

  playerSessionSecret();
  const guestGeneration = randomUUID();
  const [player] = await db.insert(playersTable).values({
    roomId: room.id,
    name: body.data.playerName,
    sessionToken: guestGeneration,
    isHost: false,
    score: 0,
    connected: true,
  }).returning();

  const result = await getRoomWithPlayers(room.id);
  res.set("Cache-Control", "no-store");
  res.json({
    room: result,
    playerId: player.id,
    playerName: player.name,
    playerSession: issuePlayerSession(room.code, player.id, guestGeneration),
  });
});

export default router;

