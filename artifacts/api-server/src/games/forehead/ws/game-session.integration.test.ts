import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import express from "express";
import WebSocket from "ws";
import cookieParser from "cookie-parser";

test("room sessions authorize real WebSocket connections and commands", { timeout: 20000 }, async () => {
  const url = new URL(process.env.GAME01_TEST_DATABASE_URL ?? "postgres://localhost/unconfigured");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/dordor_phase1_test");
  process.env.DATABASE_URL = url.href;
  process.env.SESSION_SECRET = "isolated-word-game-player-session-fixture";

  const { pool, ensureDatabaseSchema } = await import("@workspace/db");
  process.env.NODE_ENV = "production";
  await ensureDatabaseSchema();
  const { default: rooms } = await import("../routes/rooms");
  const { setupWebSocketServer } = await import("./gameServer");
  const { issuePlayerSession } = await import("../lib/player-session");
  const app = express();
  app.use(cookieParser(), express.json());
  app.use("/forehead/api", rooms);
  const server = app.listen(0, "127.0.0.1");
  const wss = setupWebSocketServer(server);
  const sockets: WebSocket[] = [];
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const http = "http://127.0.0.1:" + address.port + "/forehead/api";
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    fetch(http + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const connect = async () => {
    const socket = new WebSocket("ws://127.0.0.1:" + address.port + "/forehead/ws");
    sockets.push(socket);
    await once(socket, "open");
    return socket;
  };
  const send = (socket: WebSocket, type: string, payload: object, challenge?: string, sequence?: number) => {
    socket.send(JSON.stringify({ type, payload, challenge, sequence }));
  };
  const receive = (socket: WebSocket, type: string, timeout = 3000) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("message", listener);
      reject(new Error("Timed out waiting for " + type));
    }, timeout);
    function listener(raw: WebSocket.RawData) {
      const message = JSON.parse(raw.toString());
      if (message.type !== type) return;
      clearTimeout(timer);
      socket.off("message", listener);
      resolve(message.payload);
    }
    socket.on("message", listener);
  });
  const bind = async (roomCode: string, playerSession: string) => {
    const socket = await connect();
    const joined = receive(socket, "joined");
    const updated = receive(socket, "roomUpdate");
    send(socket, "join", { roomCode, playerSession });
    const { challenge } = await joined;
    assert.equal(typeof challenge, "string");
    await updated;
    return { socket, challenge: String(challenge) };
  };
  const rejectsSession = async (roomCode: string, playerSession: string) => {
    const socket = await connect();
    const closed = once(socket, "close");
    send(socket, "join", { roomCode, playerSession });
    assert.equal((await closed)[0], 1008);
  };
  const roomsToDelete: number[] = [];
  let categoryId: number | undefined;
  const account = randomUUID();
  try {
    await pool.query(`INSERT INTO public.hosts(id, full_name, email, phone, password_hash, remaining_minutes, permanent_test_access)
      VALUES ($1,'Fixture',$2,$3,'fixture',0,true)`, [account, account + "@example.invalid", account]);
    const { ACCESS_COOKIE, signAccessToken } = await import("../../../lib/auth");
    const { createSession } = await import("../../../lib/accounts");
    const session = await createSession(account, "host", undefined);
    const cookie = ACCESS_COOKIE + "=" + signAccessToken(account, "host", session.sessionId);
    const create = async (name: string) => {
      const response = await post("/rooms", { hostName: name, mode: "forehead", lang: "en" }, { Cookie: cookie, "Idempotency-Key": randomUUID() });
      assert.equal(response.status, 201, await response.clone().text());
      const room = await response.json() as { id: number; code: string; hostPlayerId: number; playerSession: string };
      roomsToDelete.push(room.id);
      return room;
    };
    const status = async (id: number) => (await pool.query("SELECT status FROM forehead.rooms WHERE id = $1", [id])).rows[0].status;
    const room = await create("Fixture host");
    const otherRoom = await create("Other host");
    const guestResponse = await post("/rooms/" + room.code + "/join", { playerName: "Fixture guest" });
    assert.equal(guestResponse.status, 200);
    const guest = await guestResponse.json() as { playerId: number; playerSession: string };
    assert.ok(guest.playerSession);
    const lobby = await fetch(http + "/rooms/" + room.code).then(r => r.text());
    assert.ok(!lobby.includes(room.playerSession) && !lobby.includes(guest.playerSession));
    const [host, visitor] = await Promise.all([bind(room.code, room.playerSession), bind(room.code, guest.playerSession)]);
    const unauthenticated = await connect();
    send(unauthenticated, "endGame", { roomCode: room.code });
    send(visitor.socket, "endGame", { roomCode: room.code }, visitor.challenge, 1);
    send(host.socket, "endGame", { roomCode: otherRoom.code }, host.challenge, 1);
    host.socket.send("null");
    const authorizedSetting = receive(host.socket, "roomUpdate");
    send(host.socket, "setCategory", { roomCode: room.code }, host.challenge, 2);
    await authorizedSetting;
    assert.equal(await status(room.id), "waiting");
    assert.equal(await status(otherRoom.id), "waiting");

    const concurrent = await bind(room.code, room.playerSession);
    const hostClosed = once(host.socket, "close");
    host.socket.close();
    await hostClosed;
    const end = receive(concurrent.socket, "gameEnd");
    send(concurrent.socket, "endGame", { roomCode: room.code }, concurrent.challenge, 1);
    await end;
    assert.equal(await status(room.id), "finished");

    const reset = receive(concurrent.socket, "roomUpdate");
    send(concurrent.socket, "playAgain", { roomCode: room.code }, concurrent.challenge, 2);
    await reset;
    send(concurrent.socket, "endGame", { roomCode: room.code }, concurrent.challenge, 1);
    send(concurrent.socket, "endGame", { roomCode: room.code }, host.challenge, 3);
    const afterReplay = receive(concurrent.socket, "roomUpdate");
    send(concurrent.socket, "setCategory", { roomCode: room.code }, concurrent.challenge, 3);
    await afterReplay;
    assert.equal(await status(room.id), "waiting");

    const category = await pool.query("INSERT INTO forehead.categories(name) VALUES ('Room session fixture') RETURNING id");
    categoryId = category.rows[0].id;
    await pool.query("INSERT INTO forehead.category_items(category_id, item_text) VALUES ($1,'Robin'),($1,'Owl'),($1,'Finch')", [categoryId]);
    await pool.query("UPDATE forehead.rooms SET category_id = $1 WHERE id = $2", [categoryId, room.id]);
    const round = receive(concurrent.socket, "roundStart", 12000);
    send(concurrent.socket, "startGame", { roomCode: room.code }, concurrent.challenge, 4);
    await round;
    const reveal = receive(visitor.socket, "revealInfo");
    send(concurrent.socket, "endRound", { roomCode: room.code }, concurrent.challenge, 5);
    await reveal;
    const ready = receive(concurrent.socket, "readyUpdate");
    send(visitor.socket, "playerReady", { roomCode: room.code }, visitor.challenge, 2);
    assert.deepEqual((await ready).readyPlayerIds, [guest.playerId]);

    await rejectsSession(otherRoom.code, room.playerSession);
    await rejectsSession(room.code, "invalid");
    const generation = (await pool.query("SELECT session_token FROM forehead.players WHERE id = $1", [guest.playerId])).rows[0].session_token;
    const now = Date.now;
    let expired: string;
    try {
      Date.now = () => now() - 13 * 60 * 60 * 1000;
      expired = issuePlayerSession(room.code, guest.playerId, generation);
    } finally {
      Date.now = now;
    }
    await rejectsSession(room.code, expired);
    await pool.query("UPDATE forehead.players SET session_token = NULL WHERE id = $1", [guest.playerId]);
    const revoked = once(visitor.socket, "close");
    send(visitor.socket, "playerReady", { roomCode: room.code }, visitor.challenge, 3);
    assert.equal((await revoked)[0], 1008);
    await rejectsSession(room.code, guest.playerSession);

    const large = await connect();
    const closed = once(large, "close");
    large.send("x".repeat(17 * 1024));
    assert.equal((await closed)[0], 1009);
    const entitlement = (await pool.query("SELECT remaining_minutes, active_session_ends_at FROM public.hosts WHERE id = $1", [account])).rows[0];
    assert.equal(entitlement.remaining_minutes, 0);
    assert.equal(entitlement.active_session_ends_at, null);
  } finally {
    await Promise.all(sockets.filter(socket => socket.readyState < WebSocket.CLOSING).map(async socket => {
      const closed = once(socket, "close");
      socket.close();
      await closed;
    }));
    await delay(100);
    await new Promise<void>(resolve => wss.close(() => resolve()));
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.query("DELETE FROM forehead.rooms WHERE id = ANY($1::int[])", [roomsToDelete]);
    await pool.query("DELETE FROM public.hosts WHERE id = $1", [account]);
    if (categoryId !== undefined) await pool.query("DELETE FROM forehead.categories WHERE id = $1", [categoryId]);
    await pool.end();
  }
});
