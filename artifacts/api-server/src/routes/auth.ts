import { pool as walletPool } from "@workspace/db";
import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { store } from "../lib/store.js";
import { FREE_TRIAL_MINUTES, hasActiveSession } from "../lib/host-access.js";
import {
  accountExists,
  consumeRateLimit,
  createSession,
  findAccount,
  findAccountByIdentifier,
  normalizeEmail,
  normalizePhone,
  participants,
  revokeAllSessions,
  revokeSession,
  rotateSession,
} from "../lib/accounts.js";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearSessionCookies,
  comparePassword,
  hashPassword,
  passwordNeedsRehash,
  requireAccount,
  requireHost,
  requireHostIdentity,
  safeAccount,
  setSessionCookies,
} from "../lib/auth.js";
import { verifyTurnstileToken } from "../lib/turnstile.js";

import { cancelEmailOtp, emailForChallenge, emailOtpEnabled, issueEmailOtp, OtpError, verifyEmailOtp } from "../lib/email-otp.js";

const router: IRouter = Router();
const RoleSchema = z.enum(["host", "participant"]);
const PasswordSchema = z
  .string()
  .min(3, "Password must be at least 3 characters")
  .max(72, "Password must be at most 72 characters");

const SignupSchema = z.object({
  language: z.enum(["en", "ar"]).default("en"),
  role: z.literal("host"),
  fullName: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  phone: z.string().transform(normalizePhone).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, "Use international format, for example +96550000000")),
  password: PasswordSchema,
  turnstileToken: z.string().min(1).max(2048),
});

const LoginSchema = z.object({
  role: RoleSchema,
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(72),
});

const ProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
});

const PasswordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(72),
  newPassword: PasswordSchema,
});

function requestIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

async function enforceRateLimit(
  req: Request,
  res: Response,
  scope: string,
  identifier: string,
  maxAttempts: number,
  windowSeconds: number,
): Promise<boolean> {
  const limit = await consumeRateLimit(
    `${scope}:${requestIp(req)}:${identifier.toLowerCase()}`,
    maxAttempts,
    windowSeconds,
  );
  if (limit.allowed) return true;
  res.setHeader("Retry-After", String(limit.retryAfterSeconds));
  res.status(429).json({ error: "Too many attempts. Please try again later." });
  return false;
}

function refreshCookie(req: Request): string | undefined {
  const value = req.cookies?.[REFRESH_COOKIE];
  return typeof value === "string" && value ? value : undefined;
}

function refreshSessionId(req: Request): string | undefined {
  const value = refreshCookie(req);
  const separator = value?.indexOf(".") ?? -1;
  return separator > 0 ? value!.slice(0, separator) : undefined;
}

router.post("/auth/signup", async (req, res) => {
  const result = SignupSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({
      error: "Invalid input",
      details: result.error.issues.map((issue) => issue.message),
      fields: [...new Set(result.error.issues.map((issue) => issue.path[0]).filter((field) => typeof field === "string"))],
    });
    return;
  }
  const { fullName, password } = result.data;
  const email = normalizeEmail(result.data.email);
  const phone = normalizePhone(result.data.phone);

  res.set("Cache-Control", "no-store");
  const useOtp = emailOtpEnabled();
  if (useOtp) {
    if (!(await otpLimit(req, res, "send"))) return;
  } else if (!(await enforceRateLimit(req, res, "signup", "host", 10, 60 * 60))) return;
  try {
    if (!(await verifyTurnstileToken(result.data.turnstileToken, requestIp(req)))) {
      res.status(400).json({ code: "SIGNUP_SECURITY_CHECK_FAILED", error: "Security check failed. Please try again." });
      return;
    }
  } catch (error) {
    req.log.error({ err: error }, "Signup security check unavailable");
    res.status(503).json({ error: "Signup is temporarily unavailable." });
    return;
  }
  try {
    if (useOtp && !(await otpLimit(req, res, "send", email))) return;
    const [host, participant] = await Promise.all([
      store.hosts.getByPhone(phone),
      participants.getByPhone(phone),
    ]);
    if (host || participant) {
      res.status(409).json({ code: "PHONE_ALREADY_REGISTERED", error: "This phone number is already registered. Sign in or use a different number." });
      return;
    }
  } catch (error) {
    req.log.error({ err: error }, "Signup availability check failed");
    res.status(503).json({ error: "Signup is temporarily unavailable." });
    return;
  }
  if (useOtp) {
    try {
      const passwordHash = await hashPassword(password);
      res.status(202).json(await issueEmailOtp({ fullName, email, phone, passwordHash, language: result.data.language }));
    } catch (error) { sendOtpError(res, error); }
    return;
  }
  if (await accountExists(email, phone)) {
    res.status(409).json({ error: "Email or phone is already registered" });
    return;
  }

  const passwordHash = await hashPassword(password);
  try {
    const trialStartedAt = new Date();
    const trialEndsAt = new Date(trialStartedAt.getTime() + FREE_TRIAL_MINUTES * 60 * 1000);
    const account = { ...await store.hosts.create({
      fullName,
      email,
      phone,
      passwordHash,
      phoneVerified: false,
      trialUsed: true,
      remainingMinutes: 0,
      fullAccess: true,
      trialStartedAt: trialStartedAt.toISOString(),
      trialEndsAt: trialEndsAt.toISOString(),
      activeSessionEndsAt: trialEndsAt.toISOString(),
    }), role: "host" as const };
    const grant = await createSession(account.id, account.role, req.get("user-agent"));
    setSessionCookies(res, grant);
    res.status(201).json({ account: safeAccount(account) });
  } catch (error) {
    req.log.error({ error }, "Account creation failed");
    res.status(409).json({ error: "Unable to create account" });
  }
});


async function otpLimit(req: Request, res: Response, action: "send" | "verify", email?: string) {
  const ip = requestIp(req);
  const peer = req.socket.remoteAddress ?? "unknown";
  const keys: [string, number, number][] = email ? [] : [
    [`email-otp:${action}:peer:${peer}`, 300, 900],
    [`email-otp:${action}:ip:${ip}`, action === "send" ? 12 : 50, 900],
  ];
  if (email) {
    keys.push([`email-otp:${action}:email:${email}`, action === "send" ? 8 : 25, 3600]);
    if (action === "send") keys.push([`email-otp:cooldown:${email}`, 1, 60]);
  }
  for (const [key, max, seconds] of keys) {
    const limit = await consumeRateLimit(key, max, seconds);
    if (!limit.allowed) {
      res.set("Retry-After", String(limit.retryAfterSeconds)).status(429).json({ error: "Try again later." });
      return false;
    }
  }
  return true;
}

function sendOtpError(res: Response, error: unknown) {
  const status = error instanceof OtpError ? error.status : 503;
  if (error instanceof OtpError && error.retryAfter) res.set("Retry-After", String(error.retryAfter));
  res.status(status).json({ code: status === 429 ? "SIGNUP_RATE_LIMITED" : "SIGNUP_EMAIL_UNAVAILABLE", error: status === 429 ? "Try again later." : "Email verification is temporarily unavailable." });
}

const ChallengeBody = z.object({ challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const VerifyBody = ChallengeBody.extend({ code: z.string().regex(/^\d{6}$/) });

router.post("/auth/signup/resend-otp", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!emailOtpEnabled()) { res.sendStatus(404); return; }
  const body = ChallengeBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Invalid verification request." }); return; }
  try {
    if (!(await otpLimit(req, res, "send"))) return;
    const email = await emailForChallenge(body.data.challenge);
    if (!email) { res.status(400).json({ error: "Start signup again." }); return; }
    if (!(await otpLimit(req, res, "send", email))) return;
    res.status(202).json(await issueEmailOtp(undefined, body.data.challenge));
  } catch (error) { sendOtpError(res, error); }
});

router.post("/auth/signup/verify-otp", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!emailOtpEnabled()) { res.sendStatus(404); return; }
  const body = VerifyBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Enter the six-digit code." }); return; }
  try {
    if (!(await otpLimit(req, res, "verify"))) return;
    const email = await emailForChallenge(body.data.challenge);
    if (email && !(await otpLimit(req, res, "verify", email))) return;
    const result = email && await verifyEmailOtp(body.data.challenge, body.data.code, req.get("user-agent"));
    if (result && "conflict" in result) {
      res.status(409).json({ error: "Email or phone is already registered" });
      return;
    }
    if (result) {
      setSessionCookies(res, result.grant);
      res.status(201).json({ account: safeAccount(result.account) });
      return;
    }
  } catch (error) {
    // A competing registration with a different challenge can hit the host uniqueness constraint.
    if ((error as { code?: string } | null)?.code === "23505") {
      res.status(409).json({ error: "Email or phone is already registered" });
      return;
    }
    sendOtpError(res, error);
    return;
  }
  res.status(400).json({ error: "Unable to verify this code. Check it or start signup again." });
});

router.post("/auth/signup/cancel-otp", async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (!emailOtpEnabled()) { res.sendStatus(404); return; }
  const body = ChallengeBody.safeParse(req.body);
  if (!body.success) { res.sendStatus(400); return; }
  try {
    if (!(await otpLimit(req, res, "verify"))) return;
    await cancelEmailOtp(body.data.challenge);
    res.sendStatus(204);
  } catch (error) { sendOtpError(res, error); }
});

router.post("/auth/login", async (req, res) => {
  const result = LoginSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Invalid input" });
    return;
  }
  const { role, identifier, password } = result.data;
  const normalizedIdentifier = identifier.includes("@")
    ? normalizeEmail(identifier)
    : normalizePhone(identifier);
  if (!(await enforceRateLimit(req, res, "login", `${role}:${normalizedIdentifier}`, 10, 15 * 60))) return;

  const account = await findAccountByIdentifier(role, normalizedIdentifier);
  const valid = account ? await comparePassword(password, account.passwordHash) : false;
  if (!account || !valid) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  if (passwordNeedsRehash(account.passwordHash)) {
    const passwordHash = await hashPassword(password);
    if (role === "host") await store.hosts.update(account.id, { passwordHash });
    else await participants.updatePassword(account.id, passwordHash);
  }

  const grant = await createSession(account.id, account.role, req.get("user-agent"));
  setSessionCookies(res, grant);
  res.json({ account: safeAccount(account) });
});

router.post("/auth/refresh", async (req, res) => {
  const cookie = refreshCookie(req);
  if (!cookie) {
    clearSessionCookies(res);
    res.status(401).json({ error: "Session expired" });
    return;
  }
  const grant = await rotateSession(cookie);
  if (!grant) {
    clearSessionCookies(res);
    res.status(401).json({ error: "Session expired" });
    return;
  }
  const account = await findAccount(grant.role, grant.accountId);
  if (!account) {
    await revokeSession(grant.sessionId);
    clearSessionCookies(res);
    res.status(401).json({ error: "Account is unavailable" });
    return;
  }
  setSessionCookies(res, grant);
  res.json({ account: safeAccount(account) });
});

router.get("/auth/me", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.query.optional === "1" && !req.cookies?.[ACCESS_COOKIE] && !refreshCookie(req) && !req.get("authorization")) {
    res.status(204).end();
    return;
  }
  return requireAccount(req, res, next);
}, async (req, res) => {
  const account = req.account!;
  if (account.role === "host" && process.env.TOKEN_PACKS_ENABLED === "true") {
    const wallet = await walletPool.query(`SELECT balance, ARRAY(SELECT game FROM public.token_plays WHERE host_id=$1 AND game IN ('forehead','character','spy','charades','tfadhloon') GROUP BY game HAVING max(play_number) % (CASE WHEN game IN ('charades','tfadhloon') THEN 10 WHEN game='character' THEN 4 ELSE 2 END) <> 0) AS remaining FROM public.token_wallets WHERE host_id=$1`, [account.id]);
    res.json({ ...safeAccount(account), tokenBalance: wallet.rows[0]?.balance ?? 0, tokenGames: wallet.rows[0]?.remaining ?? [] });
    return;
  }
  res.json(safeAccount(account));
});

router.post("/auth/host-session/activate", requireHost, (req, res) => {
  res.json({ active: true, sessionEndsAt: req.hostSessionEndsAt });
});

router.get("/auth/host-session", requireHostIdentity, (req, res) => {
  const host = req.hostAccount!;
  res.json({ active: hasActiveSession(host), sessionEndsAt: host.activeSessionEndsAt });
});

router.patch("/auth/profile", requireAccount, async (req, res) => {
  const result = ProfileSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Full name must be between 2 and 80 characters" });
    return;
  }
  const account = req.account!;
  const updated = account.role === "host"
    ? await store.hosts.update(account.id, { fullName: result.data.fullName })
    : await participants.updateName(account.id, result.data.fullName);
  if (!updated) {
    res.status(404).json({ error: "Account not found" });
    return;
  }
  res.json(safeAccount({ ...updated, role: account.role } as typeof account));
});

router.post("/auth/change-password", requireAccount, async (req, res) => {
  const result = PasswordChangeSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Invalid password", details: result.error.issues.map((issue) => issue.message) });
    return;
  }
  const account = req.account!;
  if (!(await comparePassword(result.data.currentPassword, account.passwordHash))) {
    res.status(401).json({ error: "Current password is incorrect" });
    return;
  }
  const passwordHash = await hashPassword(result.data.newPassword);
  if (account.role === "host") await store.hosts.update(account.id, { passwordHash });
  else await participants.updatePassword(account.id, passwordHash);

  await revokeAllSessions(account.id, account.role);
  const grant = await createSession(account.id, account.role, req.get("user-agent"));
  setSessionCookies(res, grant);
  res.status(204).send();
});

router.post("/auth/logout", async (req, res) => {
  const sessionId = req.authSessionId ?? refreshSessionId(req);
  if (sessionId) await revokeSession(sessionId);
  clearSessionCookies(res);
  res.status(204).send();
});

router.post("/auth/logout-all", requireAccount, async (req, res) => {
  await revokeAllSessions(req.account!.id, req.account!.role);
  clearSessionCookies(res);
  res.status(204).send();
});

export default router;
