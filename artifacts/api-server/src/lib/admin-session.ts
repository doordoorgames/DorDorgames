import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { pool } from "@workspace/db";

type Scope = "portal" | "forehead" | "tfadhloon" | "financial";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const match = (value: unknown, expected: string | undefined) =>
  typeof value === "string" && value.length <= 256 && !!expected &&
  timingSafeEqual(Buffer.from(hash(value), "hex"), Buffer.from(hash(expected), "hex"));

function credential(req: Request) {
  const bearer = req.get("authorization");
  const token = (bearer?.startsWith("Bearer ") ? bearer.slice(7) : req.get("x-admin-password")) ?? "";
  return /^[\w-]{43}$/.test(token) ? hash(token) : null;
}

export function adminLogin(scope: Exclude<Scope, "financial">): RequestHandler {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    // Use the socket peer because arbitrary forwarded addresses must not create buckets.
    const buckets = ["admin:global", "admin:peer:" + (req.socket.remoteAddress ?? "unknown")];
    const { rows } = await pool.query<{ attempts: number; key_hash: string }>(
      `INSERT INTO public.auth_rate_limits(key_hash, attempts, reset_at)
       SELECT key, 1, NOW() + INTERVAL '5 minutes' FROM unnest($1::text[]) AS key ORDER BY key
       ON CONFLICT (key_hash) DO UPDATE SET
         attempts = CASE WHEN auth_rate_limits.reset_at <= NOW() THEN 1 ELSE LEAST(auth_rate_limits.attempts + 1, 61) END,
         reset_at = CASE WHEN auth_rate_limits.reset_at <= NOW() THEN EXCLUDED.reset_at ELSE auth_rate_limits.reset_at END
       RETURNING attempts, key_hash`, [buckets.map(hash)],
    );
    if (rows.some(row => row.attempts > (row.key_hash === hash(buckets[0]) ? 60 : 15))) {
      res.set("Retry-After", "300").status(429).json({ error: "Too many sign-in attempts" });
      return;
    }
    const matchesPassword = match(req.body?.password, process.env.ADMIN_PASSWORD);
    const matchesUsername = match(req.body?.username, process.env.ADMIN_USERNAME ?? "admin");
    if (!matchesPassword || (scope === "portal" && !matchesUsername)) {
      res.status(401).json({ valid: false, error: "Invalid credentials" });
      return;
    }
    const token = randomBytes(32).toString("base64url");
    const reconciliationToken = scope === "portal" ? randomBytes(32).toString("base64url") : undefined;
    const family = randomUUID();
    const current = Date.now();
    await pool.query(`INSERT INTO public.admin_sessions(token_hash, scope, family_id, expires_at)
      SELECT * FROM unnest($1::text[], $2::text[], $3::uuid[], $4::timestamptz[])`,
    [reconciliationToken ? [hash(token), hash(reconciliationToken)] : [hash(token)],
     reconciliationToken ? [scope, "financial"] : [scope],
     reconciliationToken ? [family, family] : [family],
     reconciliationToken ? [new Date(current + 30 * 60_000), new Date(current + 15 * 60_000)] : [new Date(current + 30 * 60_000)]]);
    res.json({ valid: true, success: true, token, reconciliationToken, expiresIn: 1800 });
  };
}

export function requireAdminSession(scope: Scope): RequestHandler {
  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const token = credential(req);
    if (token) {
      const found = await pool.query(`SELECT 1 FROM public.admin_sessions
        WHERE token_hash = $1 AND scope = $2 AND revoked_at IS NULL AND expires_at > $3`, [token, scope, new Date()]);
      if (found.rowCount === 1) return next();
    }
    res.status(401).json({ error: "Unauthorized" });
  };
}

export function revokeAdminSession(scope: Scope): RequestHandler {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    const token = credential(req);
    if (token) await pool.query(`UPDATE public.admin_sessions SET revoked_at = NOW()
      WHERE revoked_at IS NULL AND family_id = (SELECT family_id FROM public.admin_sessions
        WHERE token_hash = $1 AND scope = $2 AND revoked_at IS NULL AND expires_at > NOW())`, [token, scope]);
    res.status(204).end();
  };
}
