import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { pool } from "@workspace/db";
import { createSession } from "./accounts.js";
import { FREE_TRIAL_MINUTES } from "./host-access.js";
import { store } from "./store.js";

export const emailOtpEnabled = () => process.env.EMAIL_OTP_ENABLED === "true";

function settings() {
  const { BREVO_API_KEY: key, BREVO_SENDER_EMAIL: email, BREVO_SENDER_NAME: name, EMAIL_OTP_SECRET: secret } = process.env;
  const budget = Number(process.env.EMAIL_OTP_DAILY_BUDGET ?? "250");
  const invalid = [
    !key?.trim() && "BREVO_API_KEY",
    !email?.trim() && "BREVO_SENDER_EMAIL",
    !name?.trim() && "BREVO_SENDER_NAME",
    (!secret || Buffer.byteLength(secret) < 32) && "EMAIL_OTP_SECRET",
    (!Number.isSafeInteger(budget) || budget < 1 || budget > 250) && "EMAIL_OTP_DAILY_BUDGET",
  ].filter(Boolean);
  if (invalid.length || !key || !email || !name || !secret) {
    console.warn("[email-otp] Invalid configuration:", invalid.join(", "));
    throw new OtpError(503);
  }
  return { key: key.trim(), email: email.trim(), name: name.trim(), secret, budget };
}

export class OtpError extends Error {
  constructor(public readonly status: 429 | 503, public readonly retryAfter?: number) {
    super("Registration verification unavailable");
  }
}

type Registration = { email: string; phone: string; fullName: string; passwordHash: string; language: "ar" | "en" };
type Challenge = {
  email: string; phone: string; full_name: string; password_hash: string;
  language: "ar" | "en"; otp_hash: string; issuance: string; attempts: number;
  usable: boolean;
};

function digest(secret: string, ...parts: string[]) {
  return createHmac("sha256", secret).update(JSON.stringify(parts)).digest("hex");
}
const challengeKey = (secret: string, token: string) => digest(secret, "signup-challenge", token);
const codeHash = (secret: string, id: string, email: string, issuance: string, code: string) =>
  digest(secret, "signup-email-otp", id, email, issuance, code);

// Keep the code as contiguous text so it can be selected and copied from the inbox.
function emailCodeHtml(code: string): string {
  return `<!doctype html>
<html lang="en" dir="ltr">
<body style="margin:0;background:#f7f7fa;color:#241a31;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
  <tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#fff;border:1px solid #e7e0ee;border-radius:12px;text-align:center">
      <tr><td style="padding:24px 24px 8px;font-size:14px;font-weight:bold;color:#592d73">Dordor Games <span lang="ar" dir="rtl">دور دور</span></td></tr>
      <tr><td style="padding:0 24px">
        <h1 style="margin:12px 0 8px;font-size:24px;line-height:1.3">Verify your email</h1>
        <p style="margin:0 0 6px;font-size:16px;line-height:1.5">Enter this code to finish creating your account.</p>
        <p lang="ar" dir="rtl" style="margin:0 0 20px;font-size:16px;line-height:1.5"><strong>أكّد بريدك الإلكتروني.</strong> أدخل هذا الرمز لإكمال إنشاء حسابك.</p>
      </td></tr>
      <tr><td style="padding:0 24px">
        <p dir="ltr" style="margin:0;padding:16px 8px;background:#f2eaf7;border-radius:8px;color:#412452;font-size:34px;font-weight:bold;letter-spacing:5px">${code}</p>
      </td></tr>
      <tr><td style="padding:16px 24px 24px;font-size:14px;line-height:1.5;color:#5d5367"><p style="margin:0 0 6px">This code expires in 5 minutes. Do not share it.</p>
        <p lang="ar" dir="rtl" style="margin:0">تنتهي صلاحية الرمز بعد 5 دقائق. لا تشاركه مع أي شخص.</p></td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

async function sendCode(config: ReturnType<typeof settings>, email: string, code: string, language: "ar" | "en") {
  const ar = language === "ar";
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": config.key, "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        sender: { email: config.email, name: config.name },
        to: [{ email }],
        subject: ar ? "رمز التحقق من بريدك الإلكتروني في دور دور" : "Your Dordor Games verification code",
        htmlContent: emailCodeHtml(code),
      }),
    });
    // Only Brevo's acceptance status enables verification. Never retry or log its response.
    const accepted = response.status === 201;
    void response.body?.cancel().catch(() => {});
    if (accepted) return;
    console.warn("[email-otp] Brevo rejected send:", response.status);
  } catch (error) {
    console.warn("[email-otp] Brevo request failed:", error instanceof Error && error.name === "TimeoutError" ? "timeout" : "transport");
    // A timeout can mean Brevo accepted the message. Leave the code unusable.
  }
  throw new OtpError(503);
}

async function transaction<T>(operation: (db: Awaited<ReturnType<typeof connect>>) => Promise<T>): Promise<T> {
  const db = await connect();
  let discard = false;
  try {
    await db.query("BEGIN");
    const value = await operation(db);
    await db.query("COMMIT");
    return value;
  } catch (error) {
    if (!(error instanceof OtpError)) {
      const code = (error as { code?: unknown } | null)?.code;
      console.warn("[email-otp] Database transaction failed:", typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : "unknown");
    }
    try { await db.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally {
    db.release(discard);
  }
}

const connect = async () => pool.connect();

export async function issueEmailOtp(registration: Registration | undefined, previous?: string) {
  const config = settings();
  const token = previous ?? randomBytes(32).toString("base64url");
  const id = challengeKey(config.secret, token);
  const issuance = randomBytes(16).toString("hex");
  let code = String(randomInt(1_000_000)).padStart(6, "0");

  const recipient = await transaction(async db => {
    await db.query("DELETE FROM public.registration_email_challenges WHERE discard_at <= NOW()");
    await db.query("DELETE FROM public.registration_email_budget WHERE day < (NOW() AT TIME ZONE 'UTC')::date - 1");
    const old = registration ? undefined : (await db.query<Pick<Challenge, "email" | "language" | "otp_hash" | "issuance">>(
      `SELECT email, language, otp_hash, issuance FROM public.registration_email_challenges
       WHERE id = $1 AND discard_at > NOW() AND resend_at <= NOW() AND attempts < 5 FOR UPDATE`, [id],
    )).rows[0];
    const current = registration ?? old;
    if (!current) throw new OtpError(429, 60);
    while (old && codeHash(config.secret, id, old.email, old.issuance, code) === old.otp_hash) {
      code = String(randomInt(1_000_000)).padStart(6, "0");
    }

    // A database-wide UTC budget includes ambiguous failures and is shared by every API replica.
    const reserve = await db.query(
      `INSERT INTO public.registration_email_budget(day, sends)
       VALUES ((NOW() AT TIME ZONE 'UTC')::date, 1)
       ON CONFLICT (day) DO UPDATE SET sends = registration_email_budget.sends + 1
       WHERE registration_email_budget.sends < $1 RETURNING sends`, [config.budget],
    );
    if (!reserve.rowCount) throw new OtpError(429, 3600);

    const hash = codeHash(config.secret, id, current.email, issuance, code);
    if (registration) {
      await db.query(
        `INSERT INTO public.registration_email_challenges
           (id, email, phone, full_name, password_hash, language, otp_hash, issuance, expires_at, resend_at, discard_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + INTERVAL '5 minutes',
                 NOW() + INTERVAL '60 seconds', NOW() + INTERVAL '30 minutes')`,
        [id, current.email, registration.phone, registration.fullName, registration.passwordHash, current.language, hash, issuance],
      );
    } else {
      await db.query(
        `UPDATE public.registration_email_challenges SET otp_hash = $2, issuance = $3, delivered = FALSE,
         expires_at = NOW() + INTERVAL '5 minutes', resend_at = NOW() + INTERVAL '60 seconds'
         WHERE id = $1`, [id, hash, issuance],
      );
    }
    return current;
  });
  await sendCode(config, recipient.email, code, recipient.language);
  const marked = await pool.query(
    `UPDATE public.registration_email_challenges SET delivered = TRUE
     WHERE id = $1 AND issuance = $2 AND expires_at > NOW()`, [id, issuance],
  );
  if (!marked.rowCount) throw new OtpError(503);
  return { challenge: token, resendAfter: 60 };
}

export async function emailForChallenge(token: string) {
  const config = settings();
  const result = await pool.query<{ email: string }>(
    "SELECT email FROM public.registration_email_challenges WHERE id = $1 AND discard_at > NOW()",
    [challengeKey(config.secret, token)],
  );
  return result.rows[0]?.email;
}

export async function cancelEmailOtp(token: string) {
  await pool.query(
    "DELETE FROM public.registration_email_challenges WHERE id = $1",
    [challengeKey(settings().secret, token)],
  );
}

export async function verifyEmailOtp(token: string, code: string, userAgent?: string) {
  const config = settings();
  const id = challengeKey(config.secret, token);
  return transaction(async db => {
    const { rows: [row] } = await db.query<Challenge>(
      `SELECT *, (delivered AND expires_at > clock_timestamp() AND discard_at > clock_timestamp()) AS usable
       FROM public.registration_email_challenges WHERE id = $1 FOR UPDATE`, [id],
    );
    if (!row?.usable || row.attempts >= 5) return;
    const hash = codeHash(config.secret, id, row.email, row.issuance, code);
    if (!timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(row.otp_hash, "hex"))) {
      await db.query("UPDATE public.registration_email_challenges SET attempts = attempts + 1 WHERE id = $1", [id]);
      return;
    }
    await db.query("DELETE FROM public.registration_email_challenges WHERE id = $1", [id]);
    const duplicate = await db.query(
      `SELECT 1 FROM public.hosts WHERE LOWER(email) = $1 OR phone = $2
       UNION ALL SELECT 1 FROM public.participants WHERE LOWER(email) = $1 OR phone = $2 LIMIT 1`,
      [row.email, row.phone],
    );
    if (duplicate.rowCount) return;

    const started = new Date();
    const ends = new Date(started.getTime() + FREE_TRIAL_MINUTES * 60_000).toISOString();
    const host = await store.hosts.create({
      email: row.email, phone: row.phone, fullName: row.full_name, passwordHash: row.password_hash,
      phoneVerified: false, trialUsed: true, remainingMinutes: 0, fullAccess: true,
      trialStartedAt: started.toISOString(), trialEndsAt: ends, activeSessionEndsAt: ends,
    }, db);
    await db.query("UPDATE public.hosts SET email_verified_at = NOW() WHERE id = $1", [host.id]);
    const grant = await createSession(host.id, "host", userAgent, db);
    return { account: { ...host, role: "host" as const }, grant };
  });
}

export async function cleanExpiredEmailChallenges() {
  await pool.query("DELETE FROM public.registration_email_challenges WHERE discard_at <= NOW()");
}