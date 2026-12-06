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

const router: IRouter = Router();
const RoleSchema = z.enum(["host", "participant"]);
const PasswordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters")
  .max(72, "Password must be at most 72 characters")
  .regex(/[A-Za-z]/, "Password must contain a letter")
  .regex(/\d/, "Password must contain a number");

const SignupSchema = z.object({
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
    res.status(400).json({ error: "Invalid input", details: result.error.issues.map((issue) => issue.message) });
    return;
  }
  const { fullName, password } = result.data;
  const email = normalizeEmail(result.data.email);
  const phone = normalizePhone(result.data.phone);

  if (!(await enforceRateLimit(req, res, "signup", "host", 10, 60 * 60))) return;
  try {
    if (!(await verifyTurnstileToken(result.data.turnstileToken, requestIp(req)))) {
      res.status(400).json({ error: "Security check failed. Please try again." });
      return;
    }
  } catch (error) {
    req.log.error({ err: error }, "Signup security check unavailable");
    res.status(503).json({ error: "Signup is temporarily unavailable." });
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
    if (role === "host") await store.hosts.updatePassword(account.id, account.passwordHash, passwordHash);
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

router.get("/auth/me", requireAccount, (req, res) => {
  res.json(safeAccount(req.account!));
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
    ? await store.hosts.updateProfile(account.id, result.data.fullName)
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
  if (account.role === "host") {
    if (!(await store.hosts.updatePassword(account.id, account.passwordHash, passwordHash))) {
      res.status(409).json({ error: "Password changed. Please sign in again." });
      return;
    }
  } else {
    await participants.updatePassword(account.id, passwordHash);
  }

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

