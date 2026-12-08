import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

test("Phase 1 PostgreSQL migrates a populated baseline, replays and rolls back the app schema bootstrap", async () => {
  const url = new URL(process.env.PHASE1_TEST_DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/dordor_phase1_test_migration");
  process.env.DATABASE_URL = url.href;
  const { pool, ensureDatabaseSchema } = await import("../lib/db/src/index.ts");
  const baseline = execFileSync("git", ["show", "7fd7111240ede6153c7c8700937f3d91b0ec8650:lib/db/src/index.ts"], { encoding: "utf8" });
  const ddl = baseline.match(/await client\.query\(`([\s\S]*?)`\)/)?.[1];
  assert.ok(ddl);
  const bootstrapOld = async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN; CREATE SCHEMA IF NOT EXISTS forehead; CREATE EXTENSION IF NOT EXISTS pgcrypto; SET LOCAL search_path TO forehead, public");
      await client.query(ddl);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  };
  try {
    await bootstrapOld();
    const owner = randomUUID();
    const invoice = randomUUID();
    await pool.query(
      "INSERT INTO public.hosts(id, full_name, email, phone, password_hash, remaining_minutes) VALUES ($1,'Migration Fixture',$2,$3,'fixture',240)",
      [owner, owner + "@example.invalid", owner],
    );
    await pool.query(`
      INSERT INTO public.payments(host_id, package_id, amount_fils, minutes, status, myfatoorah_invoice_id)
      SELECT $1, 'fixture', 2000, 120, CASE WHEN n=1 THEN 'paid' ELSE 'pending' END,
        CASE WHEN n=1 THEN $2 ELSE NULL END
      FROM generate_series(1, 1000) n`, [owner, invoice]);
    const room = (await pool.query("INSERT INTO forehead.rooms(code) VALUES ($1) RETURNING id", [owner])).rows[0].id;
    await pool.query("INSERT INTO forehead.players(room_id, name, is_host) VALUES ($1,'Fixture host',true)", [room]);
    const snapshot = async () => (await pool.query(`
      SELECT (SELECT to_jsonb(h) - 'spy_test_bots_allowed' FROM public.hosts h WHERE id=$1) AS host,
        (SELECT md5(string_agg(id::text || ':' || status || ':' || minutes, ',' ORDER BY id)) FROM public.payments WHERE host_id=$1) AS ledger,
        (SELECT count(*) FROM forehead.players WHERE room_id=$2 AND is_host) AS hosts
    `, [owner, room])).rows[0];
    const original = await snapshot();
    const blocker = await pool.connect();
    const observer = await pool.connect();
    let elapsed = 0;
    let observedExclusiveWait = false;
    let migration: Promise<void> | undefined;
    try {
      await blocker.query("BEGIN; LOCK TABLE public.payments IN ACCESS SHARE MODE");
      const begin = performance.now();
      migration = ensureDatabaseSchema().then(() => { elapsed = performance.now() - begin; });
      for (let i = 0; i < 100 && !observedExclusiveWait; i++) {
        const wait = await observer.query("SELECT 1 FROM pg_locks WHERE relation = 'public.payments'::regclass AND NOT granted AND mode = 'AccessExclusiveLock'");
        observedExclusiveWait = Boolean(wait.rowCount);
        if (!observedExclusiveWait) await delay(10);
      }
      await delay(100);
      await blocker.query("COMMIT");
      await migration;
      assert.ok(observedExclusiveWait, "the bootstrap lock wait should be observable");
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      observer.release();
      await migration?.catch(() => {});
    }
    assert.deepEqual(await snapshot(), original);
    assert.equal((await pool.query("SELECT spy_test_bots_allowed FROM public.hosts WHERE id = $1", [owner])).rows[0].spy_test_bots_allowed, false);
    const repeatStart = performance.now();
    await ensureDatabaseSchema();
    const replayMs = performance.now() - repeatStart;
    await pool.query(`INSERT INTO public.payment_financial_events(event_hash, kind, provider_id, provider_status, invoice_id)
      VALUES ($1, 'refund', $1, 'REFUNDED', $2)`, [owner, invoice]);
    await bootstrapOld();
    assert.deepEqual(await snapshot(), original);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.payment_financial_events WHERE event_hash=$1", [owner])).rows[0].n, 1);
    console.log(JSON.stringify({ syntheticPayments: 1000, observedExclusiveWait, bootstrapWithInducedWaitMs: Math.round(elapsed), replayMs: Math.round(replayMs) }));
  } finally {
    await pool.end();
  }
});
