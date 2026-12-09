import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";

test("isolated PostgreSQL commits at most one verified account and session", async () => {
  const url = new URL(process.env.EMAIL_OTP_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  assert.equal(url.pathname, "/dordor_phase1_test_email_otp");
  process.env.DATABASE_URL = url.href;
  Object.assign(process.env, {
    EMAIL_OTP_ENABLED: "true", EMAIL_OTP_SECRET: "isolated-email-otp-fixture-key-at-least-32-bytes",
    BREVO_API_KEY: "fixture", BREVO_SENDER_EMAIL: "sender@example.invalid", BREVO_SENDER_NAME: "Dordor",
    EMAIL_OTP_DAILY_BUDGET: "250",
  });
  const originalFetch = globalThis.fetch;
  const codes: string[] = [];
  globalThis.fetch = async (url, request) => {
    assert.equal(String(url), "https://api.brevo.com/v3/smtp/email");
    codes.push(JSON.parse(String(request?.body)).htmlContent.match(/>(\d{6})<\/p>/)[1]);
    return new Response(null, { status: 201 });
  };
  const { pool, ensureDatabaseSchema } = await import("@workspace/db");
  const { issueEmailOtp, verifyEmailOtp } = await import("./email-otp.js");
  const email = randomUUID() + "@example.invalid";
  const phone = "+965" + String(Math.floor(Math.random() * 90_000_000) + 10_000_000);
  try {
    await ensureDatabaseSchema();
    const input = { email, phone, fullName: "Synthetic host", passwordHash: "fixture-hash", language: "en" as const };
    const first = await issueEmailOtp(input);
    const second = await issueEmailOtp(input);
    const currentCode = codes[0];
    const outcomes = await Promise.allSettled([
      ...Array.from({ length: 4 }, () => verifyEmailOtp(first.challenge, currentCode)),
      ...Array.from({ length: 4 }, () => verifyEmailOtp(second.challenge, codes[1])),
    ]);
    assert.equal(outcomes.filter(result => result.status === "fulfilled" && result.value && "account" in result.value).length, 1);
    for (const result of outcomes) if (result.status === "rejected") assert.equal(result.reason.code, "23505");
    const host = await pool.query("SELECT id, email_verified_at, permanent_test_access FROM public.hosts WHERE email = $1", [email]);
    assert.equal(host.rowCount, 1);
    assert.ok(host.rows[0].email_verified_at);
    assert.equal(host.rows[0].permanent_test_access, false);
    assert.equal((await pool.query("SELECT id FROM public.auth_sessions WHERE account_id = $1", [host.rows[0].id])).rowCount, 1);
    assert.equal(await verifyEmailOtp(first.challenge, currentCode), undefined);
    await verifyEmailOtp(second.challenge, codes[1]);

    const otherEmail = randomUUID() + "@example.invalid";
    const other = await issueEmailOtp({ ...input, email: otherEmail });
    const otherCode = codes.at(-1)!;
    assert.equal(await verifyEmailOtp(other.challenge, otherCode === "000000" ? "000001" : "000000"), undefined);
    assert.deepEqual(await verifyEmailOtp(other.challenge, otherCode), { conflict: true });
    assert.equal(await verifyEmailOtp(other.challenge, otherCode), undefined);
    assert.equal((await pool.query("SELECT id FROM public.hosts WHERE email = $1", [otherEmail])).rowCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await pool.query("DELETE FROM public.auth_sessions WHERE account_id IN (SELECT id FROM public.hosts WHERE email = $1)", [email]);
    await pool.query("DELETE FROM public.hosts WHERE email = $1", [email]);
    await pool.query("DELETE FROM public.registration_email_challenges WHERE email = $1", [email]);
    await pool.end();
  }
});
