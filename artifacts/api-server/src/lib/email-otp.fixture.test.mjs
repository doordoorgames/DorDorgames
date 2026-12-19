import assert from "node:assert/strict";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("registration OTP lifecycle, quotas and provider fail-closed behavior", async () => {
  const state = { rows: new Map(), hosts: [], sessions: 0, sends: 0, expired: false, cooldown: false, queue: Promise.resolve() };
  const query = async (sql, args = []) => {
    const [id, value, third] = args;
    const row = state.rows.get(id);
    const result = (rows = []) => ({ rows, rowCount: rows.length });
    if (/DELETE.*WHERE discard_at|DELETE FROM public.registration_email_budget/.test(sql)) return result();
    if (sql.includes("INSERT INTO public.registration_email_budget")) {
      if (state.sends >= id) return result();
      return result([++state.sends]);
    }
    if (sql.includes("INSERT INTO public.registration_email_challenges")) {
      const [, email, phone, full_name, password_hash, language, otp_hash, issuance] = args;
      state.rows.set(id, { email, phone, full_name, password_hash, language, otp_hash, issuance, attempts: 0 });
      return result();
    }
    if (sql.includes("SELECT email,")) return result(row && !state.cooldown && row.attempts < 5 ? [row] : []);
    if (sql.includes("SET otp_hash")) {
      Object.assign(row, { otp_hash: value, issuance: third, delivered: false }); return result([row]);
    }
    if (sql.includes("SET delivered = TRUE")) {
      if (!row || value !== row.issuance) return result();
      row.delivered = true; return result([row]);
    }
    if (sql.includes("AS usable")) return result(row ? [{ ...row, usable: row.delivered && !state.expired }] : []);
    if (sql.includes("SET attempts = attempts + 1")) { row.attempts++; return result(); }
    if (sql.includes("DELETE FROM public.registration_email_challenges WHERE id")) { state.rows.delete(id); return result(); }
    if (sql.includes("UNION ALL")) return result(state.hosts.filter(host => host.email === id || host.phone === value));
    if (sql.includes("SET email_verified_at")) return result();
    throw new Error("Unexpected fixture query");
  };
  const database = {
    query,
    async connect() {
      const wait = state.queue;
      let release;
      state.queue = new Promise(resolve => { release = resolve; });
      await wait;
      return { query: async (sql, args) => /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) ? undefined : query(sql, args), release };
    },
    createHost(input) { const host = { ...input, id: "synthetic-" + state.hosts.length }; state.hosts.push(host); return host; },
    createSession(accountId, role) { state.sessions++; return { accountId, role }; },
  };
  const slot = Symbol.for("dordor.email-otp.fixture");
  globalThis[slot] = database;
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL("./email-otp.ts", import.meta.url))],
    write: false, bundle: true, platform: "node", format: "esm",
    plugins: [{ name: "controlled-data", setup(builder) {
      builder.onResolve({ filter: /^(@workspace\/db|\.\/accounts\.js|\.\/store\.js)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: `const fixture = globalThis[Symbol.for("dordor.email-otp.fixture")];
          export const pool=fixture; export const createSession=fixture.createSession;
          export const store={hosts:{create:fixture.createHost}};`,
      }));
    } }],
  });
  const { issueEmailOtp, verifyEmailOtp, emailOtpEnabled } = await import("data:text/javascript;base64," +
    Buffer.from(bundled.outputFiles[0].text).toString("base64"));
  assert.equal(emailOtpEnabled(), false);
  Object.assign(process.env, {
    EMAIL_OTP_ENABLED: "true", BREVO_API_KEY: "fixture", BREVO_SENDER_EMAIL: "sender@example.invalid",
    BREVO_SENDER_NAME: "Dordor", EMAIL_OTP_SECRET: "fixture-secret-32-bytes-long-and-synthetic", EMAIL_OTP_DAILY_BUDGET: "12",
  });
  const emails = [];
  const previousFetch = globalThis.fetch;
  let providerFails = false;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://api.brevo.com/v3/smtp/email");
    assert.equal(options.method, "POST");
    assert.ok(options.signal instanceof AbortSignal);
    const payload = JSON.parse(options.body);
    emails.push(payload);
    if (providerFails) throw new DOMException("Fixture timeout", "TimeoutError");
    return new Response(null, { status: 201 });
  };
  const latest = () => emails.at(-1).htmlContent.match(/>(\d{6})<\/p>/)[1];
  const signup = email => issueEmailOtp({ email, phone: "+965" + (50000000 + emails.length), fullName: "Fixture Host",
    passwordHash: "fixture-bcrypt-hash", language: "en" });
  try {
    const first = await signup("one@example.invalid");
    const original = latest();
    assert.equal(state.hosts.length, 0);
    assert.equal(state.sessions, 0);
    assert.notEqual([...state.rows.values()][0].otp_hash, original);
    state.cooldown = true;
    await assert.rejects(issueEmailOtp(undefined, first.challenge), { status: 429 });
    state.cooldown = false;
    await issueEmailOtp(undefined, first.challenge);
    assert.notEqual(latest(), original);
    assert.equal(await verifyEmailOtp(first.challenge, original), undefined);
    state.expired = true;
    assert.equal(await verifyEmailOtp(first.challenge, latest()), undefined);
    state.expired = false;
    const verified = await Promise.all(Array.from({ length: 8 }, () => verifyEmailOtp(first.challenge, latest())));
    assert.equal(verified.filter(Boolean).length, 1);
    assert.equal(state.hosts.length, 1);
    assert.equal(state.hosts[0].remainingMinutes, 0);
    assert.equal(state.hosts[0].activeSessionEndsAt, null);
    assert.equal(state.hosts[0].trialEndsAt, null);
    assert.equal(state.hosts[0].fullAccess, false);
    assert.equal(state.sessions, 1);
    assert.equal(await verifyEmailOtp(first.challenge, latest()), undefined);
    const duplicate = await signup("one@example.invalid");
    assert.deepEqual(await verifyEmailOtp(duplicate.challenge, latest()), { conflict: true });
    assert.equal(state.hosts.length, 1);
    assert.equal(state.sessions, 1);
    const locked = await signup("locked@example.invalid");
    const correct = latest();
    const wrong = correct === "000000" ? "000001" : "000000";
    for (let i = 0; i < 5; i++) assert.equal(await verifyEmailOtp(locked.challenge, wrong), undefined);
    assert.equal(await verifyEmailOtp(locked.challenge, correct), undefined);
    providerFails = true;
    const before = emails.length;
    await assert.rejects(signup("outage@example.invalid"), { status: 503 });
    assert.equal(emails.length, before + 1);
    assert.equal([...state.rows.values()].find(row => row.email === "outage@example.invalid").delivered, undefined);
    process.env.EMAIL_OTP_DAILY_BUDGET = String(state.sends);
    await assert.rejects(signup("quota@example.invalid"), { status: 429 });
    assert.equal(emails.length, before + 1);
  } finally {
    globalThis.fetch = previousFetch;
    delete globalThis[slot];
  }
});

test("signup uses Turnstile and persistent email/IP limits while existing login still issues a session", async () => {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../routes/auth.ts", import.meta.url))],
    bundle: true, write: false, platform: "node", format: "esm",
    plugins: [{ name: "auth-route-fixtures", setup(builder) {
      const modules = {
        "@workspace/db": "export const pool = {};",
        express: `export function Router(){const routes={};return {routes,use(){},get(){},patch(){},put(){},delete(){},post(path,...handlers){routes[path]=handlers.at(-1)}}}`,
        "../lib/accounts.js": `export const rateKeys=[]; const uses=new Map();
          export async function consumeRateLimit(key,max){rateKeys.push(key);const hits=(uses.get(key)||0)+1;uses.set(key,hits);return {allowed:hits<=max,retryAfterSeconds:60};}
          export const normalizeEmail=s=>s.trim().toLowerCase(), normalizePhone=s=>s;
          export const accountExists=()=>{throw Error("Do not query existence before verification")};
          export const findAccountByIdentifier=async()=>({id:"existing",role:"host",passwordHash:"fixture",permanentTestAccess:true});
          export const createSession=async()=>({sessionId:"existing-session"}), findAccount=()=>{}, participants={getByPhone:async()=>undefined},
          revokeAllSessions=()=>{},revokeSession=()=>{},rotateSession=()=>{},revokeRefreshSession=()=>{};`,
        "../lib/auth.js": `export const comparePassword=async(p)=>p==="valid-password", passwordNeedsRehash=()=>false,
          safeAccount=({passwordHash,...account})=>account,setSessionCookies=(res,grant)=>{res.grant=grant},
          hashPassword=async()=>"fixture", ACCESS_COOKIE="access", REFRESH_COOKIE="refresh", clearSessionCookies=()=>{},requireAccount=()=>{},
          requireHost=()=>{},requireHostIdentity=()=>{};`,
        "../lib/email-otp.js": `export const emailOtpEnabled=()=>true, issueEmailOtp=async()=>({challenge:"fixture",resendAfter:60}),
          cancelEmailOtp=()=>{},emailForChallenge=()=>{},verifyEmailOtp=()=>{}; export class OtpError extends Error{}`,
        "../lib/turnstile.js": `export const verifyTurnstileToken=async token=>token==="valid-check"`,
        "../lib/host-access.js": `export const hasActiveSession=()=>true`,
        "../lib/store.js": `export const store={hosts:{getByPhone:async()=>undefined}}`,
      };
      builder.onResolve({ filter: /^(@workspace\/db|express|\.\.\/lib\/(accounts|auth|email-otp|turnstile|store|host-access)\.js)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: modules[args.path] }));
    } }],
  });
  const { default: router } = await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64")).catch(error => { throw new Error(error.message); });
  async function run(path, body, ip = "192.0.2.1") {
    const res = {
      statusCode: 200, set() { return this; }, setHeader() {},
      status(value) { this.statusCode = value; return this; }, json(value) { this.body = value; },
    };
    await router.routes[path]({ body, ip, socket: { remoteAddress: ip }, get() {}, log: { error() {} } }, res);
    return res;
  }
  const signup = { role:"host", fullName:"Synthetic Host", email:"guest@example.invalid", phone:"+96550000000",
    password:"fixturePass123", turnstileToken:"invalid-check" };
  assert.equal((await run("/auth/signup", signup)).statusCode, 400);
  signup.turnstileToken = "valid-check";
  const accepted = await run("/auth/signup", signup);
  assert.equal(accepted.statusCode, 202);
  assert.equal(accepted.grant, undefined);
  assert.equal((await run("/auth/signup", signup, "192.0.2.2")).statusCode, 429);
  for (let i = 0; i < 10; i++) {
    assert.equal((await run("/auth/signup", { ...signup, email: `guest${i}@example.invalid` })).statusCode, 202);
  }
  assert.equal((await run("/auth/signup", { ...signup, email: "new@example.invalid" })).statusCode, 429);
  const existing = await run("/auth/login", { role:"host", identifier:"existing@example.invalid", password:"valid-password" });
  assert.equal(existing.statusCode, 200);
  assert.equal(existing.body.account.permanentTestAccess, true);
  assert.equal(existing.grant.sessionId, "existing-session");
});
