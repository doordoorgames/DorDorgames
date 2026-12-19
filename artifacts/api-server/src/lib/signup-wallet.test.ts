import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Only enable on a disposable database with the host and wallet schemas installed.
test("new host gets five tokens once and no timed session", {
  skip: process.env.ISOLATED_SIGNUP_DB !== "true",
}, async () => {
  const { pool } = await import("@workspace/db");
  const { store } = await import("./store.js");
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const input = {
      fullName: "Signup fixture", email: randomUUID() + "@example.invalid",
      phone: "+96550000001", passwordHash: "fixture", phoneVerified: false,
      trialUsed: true, remainingMinutes: 0, fullAccess: false,
      trialStartedAt: null, trialEndsAt: null, activeSessionEndsAt: null,
    };
    const host = await store.hosts.create(input, db);
    assert.equal(host.activeSessionEndsAt, null);
    assert.equal(host.remainingMinutes, 0);
    await db.query("SAVEPOINT duplicate");
    await assert.rejects(store.hosts.create(input, db), { code: "23505" });
    await db.query("ROLLBACK TO duplicate");
    const result = await db.query("SELECT balance FROM public.token_wallets WHERE host_id=$1", [host.id]);
    assert.deepEqual(result.rows, [{ balance: 5 }]);
  } finally {
    try { await db.query("ROLLBACK"); } finally { db.release(); }
  }
});
