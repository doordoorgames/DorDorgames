import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SessionGrant } from "./accounts.js";

const lifetime = 15 * 60_000;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

// Bind to the current high-entropy refresh secret without exposing it to JS.
function mac(hash: string, order: string, payload: string) {
  return createHmac("sha256", hash).update("checkout-return:v1:" + order + ":" + payload).digest("base64url");
}

export function checkoutProof(order: string, sid: string | undefined, cookie: unknown, now = Date.now()) {
  if (!sid || typeof cookie !== "string" || !cookie.startsWith(sid + ".")) return;
  const token = cookie.slice(sid.length + 1);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return;
  const payload = sid + "." + (now + lifetime);
  return payload + "." + mac(digest(token), order, payload);
}

export interface CheckoutSessions {
  current(sid: string, order: string): Promise<string | undefined>;
  consume(sid: string, previous: string, next: string): Promise<string | undefined>;
}

export async function resumeCheckout(db: CheckoutSessions, order: string, proof: unknown, now = Date.now()): Promise<SessionGrant | undefined> {
  if (typeof proof !== "string" || proof.length > 100) return;
  const match = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(proof);
  if (!match) return;
  const [, sid, expiry, signature] = match;
  if (!sid || !signature || Number(expiry) <= now || Number(expiry) > now + lifetime) return;
  const previous = await db.current(sid, order);
  if (!previous || !timingSafeEqual(Buffer.from(signature), Buffer.from(mac(previous, order, sid + "." + expiry)))) return;
  const refreshToken = randomBytes(32).toString("base64url");
  const accountId = await db.consume(sid, previous, digest(refreshToken));
  if (accountId) return { sessionId: sid, refreshToken, accountId, role: "host" };
}
