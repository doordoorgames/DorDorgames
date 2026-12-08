import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";

test("refresh rotation has one winner, rejects unknown credentials, and revokes known replay", async () => {
  const url = new URL(process.env.PHASE1_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  assert.equal(url.pathname, "/dordor_phase1_test_refresh");
  process.env.DATABASE_URL = url.href;
  const { pool, ensureDatabaseSchema } = await import("@workspace/db");
  const { createSession, rotateSession, revokeRefreshSession, sessionIsActive } = await import("./accounts.js");
  const account = randomUUID();
  const cookie = (session: Awaited<ReturnType<typeof createSession>>) => `${session.sessionId}.${session.refreshToken}`;
  try {
    await ensureDatabaseSchema();
    const initial = await createSession(account, "participant");
    const outcomes = await Promise.all(Array.from({ length: 8 }, () => rotateSession(cookie(initial))));
    const winners = outcomes.filter(outcome => outcome && outcome !== "in-progress");
    assert.equal(winners.length, 1);
    assert.equal(outcomes.filter(outcome => outcome === "in-progress").length, 7);
    const winner = winners[0];
    assert.ok(winner && winner !== "in-progress");
    const unknown = `${initial.sessionId}.${randomBytes(32).toString("base64url")}`;
    assert.equal(await rotateSession(unknown), undefined);
    await revokeRefreshSession(unknown);
    assert.equal(await sessionIsActive(initial.sessionId, account, "participant"), true);
    await pool.query("UPDATE public.auth_sessions SET last_used_at = NOW() - INTERVAL '6 seconds' WHERE id = $1", [initial.sessionId]);
    assert.equal(await rotateSession(cookie(initial)), undefined);
    assert.equal(await rotateSession(cookie(winner)), undefined);

    const second = await createSession(account, "participant");
    await revokeRefreshSession(cookie(second));
    assert.equal(await sessionIsActive(second.sessionId, account, "participant"), false);
  } finally {
    await pool.query("DELETE FROM public.auth_sessions WHERE account_id = $1", [account]);
    await pool.end();
  }
});
