import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { firebaseRoomStore } from "./firebase-rooms.js";

function isolatedDatabase() {
  const address = new URL(process.env.PHASE1_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(address.hostname));
  assert.equal(address.pathname, "/dordor_phase1_test");
  process.env.DATABASE_URL = address.href;
}

if (process.env.SPY_FIXTURE_CHILD === "1") {
  isolatedDatabase();
  void import("./activation.js").then(async ({ activateSpyRoom }) => {
    const remote = firebaseRoomStore(new URL(process.env.SPY_FIXTURE_ORIGIN!), async () => "fixture");
    await activateSpyRoom(process.env.SPY_FIXTURE_HOST!, process.env.SPY_FIXTURE_REQUEST!, "Host", "en", {
      ...remote,
      create: async intent => {
        assert.equal(await remote.create(intent), "ready");
        process.exit(41);
      },
    });
  }).catch(error => { console.error(error); process.exit(1); });
} else {
  test("Spy activation with isolated PostgreSQL and a controlled Firebase REST adapter", async () => {
    isolatedDatabase();
    const { pool, ensureDatabaseSchema } = await import("@workspace/db");
    const { activateSpyRoom } = await import("./activation.js");
    type Lobby = { status: string; hostId: string; activationId: string; playersById: Record<string, { nickname: string }>; playerOrder: string[] };
    const rooms = new Map<string, Lobby>();
    let fault: "room" | "participant" | "response" | undefined;
    let writes = 0;
    const server = createServer(async (req, res) => {
      const code = req.url!.split("/").at(-1)!.split(".")[0];
      const current = rooms.get(code);
      const tag = JSON.stringify(JSON.stringify(current ?? null));
      if (req.headers.authorization !== "Bearer fixture") { res.statusCode = 401; return res.end(); }
      if (req.method === "GET" && req.headers["x-firebase-etag"] === "true") {
        res.setHeader("etag", tag);
        return res.end(JSON.stringify(current ?? null));
      }
      let body = "";
      for await (const part of req) body += part;
      const value = JSON.parse(body) as Lobby;
      if (req.method !== "PUT" || req.headers["if-match"] !== tag) { res.statusCode = 412; return res.end(); }
      if (fault === "room" || (fault === "participant" && value.playersById?.[value.hostId])) {
        res.statusCode = fault === "room" ? 503 : 400;
        fault = undefined;
        return res.end();
      }
      rooms.set(code, value);
      if (value.status === "waiting") writes++;
      if (fault === "response") { fault = undefined; return res.destroy(); }
      return res.end(JSON.stringify(value));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    const remote = firebaseRoomStore(new URL(origin), async () => "fixture");
    const [host, other, permanent] = [randomUUID(), randomUUID(), randomUUID()];
    const activate = (id: string, account = host, nickname = "Host") => activateSpyRoom(account, id, nickname, "en", remote);
    const balance = async (account = host) => (await pool.query("SELECT remaining_minutes FROM public.hosts WHERE id = $1", [account])).rows[0].remaining_minutes;
    const codeOf = async (id: string): Promise<string> =>
      (await pool.query("SELECT code FROM public.spy_room_activations WHERE request_id = $1", [id])).rows[0].code;
    try {
      await ensureDatabaseSchema();
      for (const account of [host, other, permanent]) {
        await pool.query(`
          INSERT INTO public.hosts(id, full_name, email, phone, password_hash, remaining_minutes, permanent_test_access)
          VALUES ($1, 'Fixture', $2, $3, 'fixture', 240, $4)
        `, [account, account + "@example.invalid", account, account === permanent]);
      }
      for (const failure of ["room", "participant"] as const) {
        const id = randomUUID();
        fault = failure;
        await assert.rejects(activate(id), /room write failed/);
        assert.equal(await balance(), 240);
        assert.equal(rooms.has(await codeOf(id)), false);
      }

      const lost = randomUUID();
      fault = "response";
      await assert.rejects(activate(lost));
      assert.equal(await balance(), 240);
      assert.equal(await activate(lost, other), "conflict");
      const priorWrites = writes;
      const [created, duplicate, another] = await Promise.all([activate(lost), activate(lost), activate(randomUUID())]);
      assert.deepEqual(created, duplicate);
      assert.ok(typeof created === "object" && typeof another === "object");
      assert.equal(writes - priorWrites, 1);
      assert.equal(await balance(), 60);
      const lobby = rooms.get(created.code)!;
      assert.equal(lobby.playersById[created.playerId].nickname, "Host");

      const interrupted = randomUUID();
      const child = spawn(process.execPath, [process.argv[1]], { env: {
        ...process.env, SPY_FIXTURE_CHILD: "1", SPY_FIXTURE_ORIGIN: origin,
        SPY_FIXTURE_REQUEST: interrupted, SPY_FIXTURE_HOST: other,
      }, stdio: ["ignore", "ignore", "inherit"] });
      assert.deepEqual(await once(child, "exit"), [41, null]);
      assert.equal(await balance(other), 240);
      assert.ok(typeof await activate(interrupted, other) === "object");
      assert.equal(await balance(other), 60);

      await pool.query(`
        CREATE FUNCTION public.spy_fixture_rollback() RETURNS trigger LANGUAGE plpgsql AS $fn$
        BEGIN RAISE EXCEPTION 'fixture central write failure'; END;
        $fn$;
        CREATE TRIGGER spy_fixture_rollback BEFORE UPDATE ON public.spy_room_activations
        FOR EACH ROW WHEN (NEW.nickname = 'Rollback Fixture' AND NEW.state = 'complete')
        EXECUTE FUNCTION public.spy_fixture_rollback()
      `);
      const rollback = randomUUID();
      try {
        await pool.query("UPDATE public.hosts SET active_session_ends_at = NULL WHERE id = $1", [host]);
        await assert.rejects(activate(rollback, host, "Rollback Fixture"), /fixture central write failure/);
        assert.equal(await balance(), 60);
      } finally {
        await pool.query("DROP TRIGGER spy_fixture_rollback ON public.spy_room_activations; DROP FUNCTION public.spy_fixture_rollback()");
      }
      const foreign = randomUUID();
      fault = "room";
      await assert.rejects(activate(foreign));
      const foreignCode = await codeOf(foreign);
      rooms.set(foreignCode, lobby);
      await pool.query("UPDATE public.hosts SET remaining_minutes = 0, active_session_ends_at = NULL WHERE id = $1", [host]);
      assert.equal(await activate(rollback, host, "Rollback Fixture"), "denied");
      assert.equal(rooms.get(await codeOf(rollback))?.status, "activation-cancelled");
      assert.equal(await activate(foreign), "denied");
      assert.equal(rooms.get(foreignCode), lobby);
      assert.deepEqual(await activate(lost), created);
      assert.equal(await balance(), 0);
      const exhausted = randomUUID();
      const roomCount = rooms.size;
      assert.equal(await activate(exhausted), "denied");
      assert.equal(rooms.size, roomCount);

      const test99 = await activate(randomUUID(), permanent, "Test99");
      assert.ok(typeof test99 === "object");
      assert.equal(test99.sessionEndsAt, null);
      assert.equal(await balance(permanent), 240);
      assert.equal(Object.keys(rooms.get(test99.code)!.playersById).length, 4);

      const browserRoom = structuredClone(lobby);
      const values = new Map<string, string>();
      const browser = { SpyCore: undefined as undefined | { joinRoom(code: string, name: string): Promise<{ playerId: string }> } };
      const firebase = {
        apps: [{}],
        database: Object.assign(() => ({
          ref: (path: string) => {
            const keys = path.split("/").slice(2);
            const parent = () => keys.slice(0, -1).reduce<Record<string, unknown>>(
              (obj, key) => obj[key] as Record<string, unknown>, browserRoom as unknown as Record<string, unknown>,
            );
            const key = keys.at(-1)!;
            const get = () => keys.length ? parent()[key] : browserRoom;
            const snap = () => ({ val: get, exists: () => get() != null });
            return {
              on() {},
              async once() { return snap(); },
              async set(value: unknown) { parent()[key] = value; },
              async transaction(update: (value: unknown) => unknown) {
                parent()[key] = update(get());
                return { committed: true, snapshot: snap() };
              },
            };
          },
        }), { ServerValue: { TIMESTAMP: 1 } }),
      };
      runInNewContext(readFileSync("artifacts/spy-game/public/spy-core.js", "utf8"), {
        firebase, crypto: globalThis.crypto, TextEncoder, window: browser,
        localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) },
      });
      const guest = await browser.SpyCore!.joinRoom(created.code, "Guest");
      assert.equal(browserRoom.playersById[guest.playerId].nickname, "Guest");
      assert.ok(browserRoom.playerOrder.includes(guest.playerId));
    } finally {
      server.closeAllConnections();
      server.close();
      await pool.end();
    }
  });
}
