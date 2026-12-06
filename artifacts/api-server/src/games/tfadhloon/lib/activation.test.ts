import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import pg from "pg";

test("Tfadhloon activation recovers across independent PostgreSQL transactions", async () => {
  const central = new URL(process.env.PHASE1_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(central.hostname));
  assert.equal(central.pathname, "/dordor_phase1_test");
  const external = new URL(central);
  external.pathname = "/dordor_phase1_test_tfadhloon";
  process.env.DATABASE_URL = central.href;

  const { pool, ensureDatabaseSchema } = await import("@workspace/db");
  const { activateRoom } = await import("./activation.js");
  const fixture = new pg.Pool({ connectionString: external.href });
  const host = randomUUID();
  const other = randomUUID();
  const code = (n: number) => String(71000 + n);
  const room = (n: number) => ({ code: code(n), name: "Fixture", language: "en" as const });
  try {
    await ensureDatabaseSchema();
    await fixture.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
      END $$;
      CREATE TABLE IF NOT EXISTS public.games(code text PRIMARY KEY, host text, status text, player_order text[], game_language text);
      CREATE TABLE IF NOT EXISTS public.players(game_code text REFERENCES games(code), name text, is_host boolean, is_ready boolean,
        CHECK (game_code <> '71001' OR name <> 'Fixture'));
      TRUNCATE players, games;
    `);
    await fixture.query(readFileSync("artifacts/api-server/src/games/tfadhloon/supabase-room-activation.sql", "utf8"));
    await fixture.query("TRUNCATE public.tfadhloon_room_claims");
    const permissions = await fixture.query(`
      SELECT has_function_privilege('anon', 'public.tfadhloon_activate_room(text,text,uuid,text,text)', 'EXECUTE') AS anon,
        has_function_privilege('service_role', 'public.tfadhloon_activate_room(text,text,uuid,text,text)', 'EXECUTE') AS service
    `);
    assert.deepEqual(permissions.rows[0], { anon: false, service: true });
    await pool.query("DELETE FROM public.tfadhloon_room_activations WHERE code BETWEEN '71000' AND '71099'");
    for (const id of [host, other]) {
      await pool.query(
        "INSERT INTO public.hosts(id, full_name, email, phone, password_hash, remaining_minutes) VALUES ($1,'Fixture',$2,$3,'fixture',240)",
        [id, id + "@example.invalid", id],
      );
    }
    const balance = async () => (await pool.query("SELECT remaining_minutes FROM public.hosts WHERE id = $1", [host])).rows[0].remaining_minutes;
    const expires = () => pool.query("UPDATE public.hosts SET active_session_ends_at = NOW() - interval '1 second' WHERE id = $1", [host]);
    const write = async (action: "create" | "cancel", input: Parameters<Parameters<typeof activateRoom>[2]>[1], token: string) =>
      (await fixture.query("SELECT public.tfadhloon_activate_room($1,$2,$3,$4,$5) AS result",
        [action, input.code, token, input.name, input.language])).rows[0].result as boolean;

    await assert.rejects(activateRoom(host, room(1), write), /check constraint/);
    assert.equal(await balance(), 240);
    assert.equal((await fixture.query("SELECT 1 FROM games WHERE code = $1", [code(1)])).rowCount, 0);

    await assert.rejects(activateRoom(host, room(2), async (...args) => {
      assert.equal(await write(...args), true);
      throw new Error("response lost after external commit");
    }), /response lost/);
    assert.equal(await balance(), 240);
    assert.equal(await activateRoom(other, room(2), write), "conflict");
    const results = await Promise.all([
      activateRoom(host, room(2), write), activateRoom(host, room(2), write), activateRoom(host, room(3), write),
    ]);
    assert.ok(results.every(result => typeof result === "object"));
    assert.deepEqual(results[0], results[1]);
    assert.equal(await balance(), 60);
    assert.equal((await fixture.query("SELECT 1 FROM players WHERE game_code = $1", [code(2)])).rowCount, 1);
    await expires();
    assert.deepEqual(await activateRoom(host, room(2), write), results[0]);
    assert.equal(await balance(), 60);

    await assert.rejects(activateRoom(host, room(4), async (...args) => {
      assert.equal(await write(...args), true);
      throw new Error("connection lost");
    }), /connection lost/);
    await pool.query("UPDATE public.hosts SET remaining_minutes = 0 WHERE id = $1", [host]);
    assert.equal(await activateRoom(host, room(4), write), "denied");
    assert.equal(await activateRoom(host, room(4), write), "denied");
    assert.equal((await fixture.query("SELECT 1 FROM games WHERE code = $1", [code(4)])).rowCount, 0);
    const { rows: [claim] } = await fixture.query("SELECT token FROM public.tfadhloon_room_claims WHERE code = $1", [code(4)]);
    assert.equal(await write("create", room(4), claim.token), false);

    await fixture.query("INSERT INTO games(code, host, status) VALUES ($1, 'Existing host', 'lobby')", [code(5)]);
    await pool.query("UPDATE public.hosts SET permanent_test_access = TRUE WHERE id = $1", [host]);
    assert.equal(await activateRoom(host, room(5), write), "conflict");
    assert.equal((await fixture.query("SELECT host FROM games WHERE code = $1", [code(5)])).rows[0].host, "Existing host");
    assert.deepEqual(await activateRoom(host, room(6), write), { sessionEndsAt: null });
    assert.equal(await balance(), 0);

    await pool.query(`
      CREATE OR REPLACE FUNCTION public.fixture_fail_activation() RETURNS trigger LANGUAGE plpgsql AS $fixture$
      BEGIN RAISE EXCEPTION 'fixture central commit failure'; END;
      $fixture$;
      CREATE TRIGGER fixture_fail_activation BEFORE UPDATE ON public.tfadhloon_room_activations
      FOR EACH ROW WHEN (NEW.code = '71007' AND NEW.state = 'complete')
      EXECUTE FUNCTION public.fixture_fail_activation()
    `);
    try {
      await assert.rejects(activateRoom(other, room(7), write), /fixture central commit failure/);
      assert.equal((await pool.query("SELECT remaining_minutes FROM public.hosts WHERE id = $1", [other])).rows[0].remaining_minutes, 240);
      assert.equal((await fixture.query("SELECT 1 FROM games WHERE code = $1", [code(7)])).rowCount, 1);
    } finally {
      await pool.query("DROP TRIGGER fixture_fail_activation ON public.tfadhloon_room_activations; DROP FUNCTION public.fixture_fail_activation()");
    }
    assert.ok(typeof await activateRoom(other, room(7), write) === "object");
    assert.equal((await pool.query("SELECT remaining_minutes FROM public.hosts WHERE id = $1", [other])).rows[0].remaining_minutes, 60);
  } finally {
    await pool.end();
    await fixture.end();
  }
});
