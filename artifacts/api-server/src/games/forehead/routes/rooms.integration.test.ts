import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import cookieParser from "cookie-parser";

async function start() {
  const url = new URL(process.env.PHASE1_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
  assert.equal(url.pathname, "/dordor_phase1_test");
  process.env.DATABASE_URL = url.href;
  process.env.SESSION_SECRET = "word-games-local-fixture-signing-secret";
  const { pool, ensureDatabaseSchema } = await import("@workspace/db");
  const { ACCESS_COOKIE, signAccessToken } = await import("../../../lib/auth.js");
  const { createSession } = await import("../../../lib/accounts.js");
  const { default: router } = await import("./rooms.js");
  await ensureDatabaseSchema();

  const app = express();
  app.use(cookieParser(), express.json());
  // Drop the response after the actual route has computed and committed it.
  app.use((req, res, next) => {
    if (req.get("fixture-drop-response") === "yes") res.json = () => { res.destroy(); return res; };
    next();
  });
  app.use("/forehead/api", router);
  app.use((error: Error & { cause?: Error }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: error.cause?.message ?? error.message });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const close = async () => {
    server.closeAllConnections();
    server.close();
    await pool.end();
  };
  return { pool, origin, close, createSession, ACCESS_COOKIE, signAccessToken };
}

if (process.env.WORD_FIXTURE_CHILD === "1") {
  void start().then(({ origin }) => { process.send?.(origin); }).catch(error => {
    console.error(error);
    process.exit(1);
  });
} else {
  test("integrated Word Games rooms, debit and keyed replay on isolated PostgreSQL", async () => {
    const fixture = await start();
    const { pool } = fixture;
    const host = async (minutes: number, options: { permanent?: boolean; expired?: boolean } = {}) => {
      const id = randomUUID();
      await pool.query(`
        INSERT INTO public.hosts(id, full_name, email, phone, password_hash, remaining_minutes, permanent_test_access, active_session_ends_at)
        VALUES ($1,'Fixture',$2,$3,'fixture',$4,$5,CASE WHEN $6 THEN NOW() - INTERVAL '1 minute' ELSE NULL END)
      `, [id, id + "@example.invalid", id, minutes, options.permanent ?? false, options.expired ?? false]);
      const session = await fixture.createSession(id, "host", undefined);
      return { id, cookie: fixture.ACCESS_COOKIE + "=" + fixture.signAccessToken(id, "host", session.sessionId) };
    };
    const state = async (id: string) => (await pool.query(
      "SELECT remaining_minutes, active_session_ends_at, full_access FROM public.hosts WHERE id = $1", [id],
    )).rows[0];
    const counts = async () => (await pool.query(`
      SELECT (SELECT count(*)::int FROM forehead.rooms) AS rooms,
             (SELECT count(*)::int FROM forehead.players) AS players,
             (SELECT count(*)::int FROM forehead.room_creation_requests) AS requests
    `)).rows[0];
    const create = (account: { cookie: string }, key: string, name = "Fixture Host", options: { drop?: boolean; origin?: string } = {}) =>
      fetch((options.origin ?? fixture.origin) + "/forehead/api/rooms", {
        method: "POST",
        headers: { Cookie: account.cookie, "Idempotency-Key": key, "Content-Type": "application/json",
          ...(options.drop ? { "Fixture-Drop-Response": "yes" } : {}) },
        body: JSON.stringify({ hostName: name, mode: "forehead", lang: "en" }),
      });
    const room = async (response: Response) => {
      assert.equal(response.status, 201, await response.clone().text());
      return await response.json() as { id: number; code: string; hostPlayerId: number; accessEndsAt: string | null; players: { id: number; name: string; isHost: boolean }[] };
    };

    try {
      for (const [table, event] of [
        ["public.hosts", "UPDATE"], ["forehead.rooms", "INSERT"],
        ["forehead.players", "INSERT"], ["forehead.room_creation_requests", "INSERT"],
      ] as const) {
        const account = await host(240);
        const key = randomUUID();
        const original = await state(account.id);
        const before = await counts();
        await pool.query(`
          CREATE FUNCTION public.word_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $fixture$
          BEGIN RAISE EXCEPTION 'controlled fixture write failure'; END;
          $fixture$;
          CREATE TRIGGER word_fixture_fail BEFORE ${event} ON ${table}
          FOR EACH ROW EXECUTE FUNCTION public.word_fixture_fail()
        `);
        try {
          assert.equal((await create(account, key)).status, 500, table);
          assert.deepEqual(await counts(), before, table);
          assert.deepEqual(await state(account.id), original, table);
        } finally {
          await pool.query(`DROP TRIGGER word_fixture_fail ON ${table}; DROP FUNCTION public.word_fixture_fail()`);
        }
        await room(await create(account, key));
        assert.equal((await state(account.id)).remaining_minutes, 60);
      }

      const account = await host(240);
      const key = randomUUID();
      const before = await counts();
      const same = await Promise.all([create(account, key), create(account, key), create(account, key)]).then(responses => Promise.all(responses.map(room)));
      assert.ok(same.every(result => result.id === same[0].id && result.hostPlayerId === same[0].hostPlayerId));
      assert.equal(same[0].players.filter(p => p.isHost && p.id === same[0].hostPlayerId).length, 1);
      assert.deepEqual(await counts(), { rooms: before.rooms + 1, players: before.players + 1, requests: before.requests + 1 });
      assert.equal((await state(account.id)).remaining_minutes, 60);
      assert.equal((await create(account, key, "Different Host")).status, 409);
      assert.equal((await state(account.id)).remaining_minutes, 60);
      const other = await host(240);
      const isolated = await room(await create(other, key, "Different Host"));
      assert.notEqual(isolated.id, same[0].id);
      assert.equal((await state(other.id)).remaining_minutes, 60);

      const parallel = await host(240);
      const different = await Promise.all([create(parallel, randomUUID()), create(parallel, randomUUID())]).then(responses => Promise.all(responses.map(room)));
      assert.notEqual(different[0].id, different[1].id);
      assert.equal(different[0].accessEndsAt, different[1].accessEndsAt);
      assert.equal((await state(parallel.id)).remaining_minutes, 60);

      for (const expired of [false, true]) {
        const denied = await host(0, { expired });
        const before = await counts();
        const original = await state(denied.id);
        assert.equal((await create(denied, randomUUID())).status, 403);
        assert.deepEqual(await state(denied.id), original);
        assert.deepEqual(await counts(), before);
      }
      const expiredWithCredit = await host(7, { expired: true });
      const renewed = await room(await create(expiredWithCredit, randomUUID()));
      assert.ok(Date.parse(renewed.accessEndsAt!) > Date.now());
      assert.equal((await state(expiredWithCredit.id)).remaining_minutes, 0);

      const permanent = await host(0, { expired: true, permanent: true });
      const test99State = await state(permanent.id);
      const unlimited = await room(await create(permanent, randomUUID(), "Test99"));
      assert.equal(unlimited.accessEndsAt, null);
      assert.deepEqual(await state(permanent.id), test99State);
      const guest = await fetch(fixture.origin + "/forehead/api/rooms/" + unlimited.code + "/join", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ playerName: "Guest" }),
      });
      assert.equal(guest.status, 200);
      const joined = await guest.json() as { playerName: string; room: typeof unlimited };
      assert.equal(joined.playerName, "Guest");
      assert.ok(joined.room.players.some(p => p.name === "Guest" && !p.isHost));

      const lost = await host(180);
      const lostKey = randomUUID();
      const child = spawn(process.execPath, [process.argv[1]], {
        env: { ...process.env, WORD_FIXTURE_CHILD: "1" },
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      });
      try {
        const [origin] = await once(child, "message", { signal: AbortSignal.timeout(15000) });
        await assert.rejects(create(lost, lostKey, "Lost Response", { drop: true, origin }));
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          const exited = once(child, "exit");
          child.kill();
          await exited;
        }
      }
      const committed = (await pool.query(
        "SELECT room_id, player_id FROM forehead.room_creation_requests WHERE host_id = $1 AND request_key = $2", [lost.id, lostKey],
      )).rows[0];
      assert.ok(committed);
      await pool.query("UPDATE public.hosts SET active_session_ends_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [lost.id]);
      const replay = await room(await create(lost, lostKey, "Lost Response"));
      assert.equal(replay.id, committed.room_id);
      assert.equal(replay.hostPlayerId, committed.player_id);
      assert.equal((await state(lost.id)).remaining_minutes, 0);
    } finally {
      await fixture.close();
    }
  });
}
