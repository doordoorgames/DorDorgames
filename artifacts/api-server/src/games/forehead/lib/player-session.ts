import { createHmac, timingSafeEqual } from "node:crypto";

export function playerSessionSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must have at least 32 characters");
  return secret;
}

function sign(claim: string) {
  return createHmac("sha256", playerSessionSecret()).update("forehead-player-v1:" + claim).digest();
}

export function issuePlayerSession(roomCode: string, playerId: number, generation: string) {
  const claim = [roomCode, playerId, Date.now() + 12 * 60 * 60 * 1000, generation].join(".");
  return claim + "." + sign(claim).toString("base64url");
}

export function readPlayerSession(token: unknown) {
  if (typeof token !== "string" || token.length > 160) return null;
  const match = /^([A-Z0-9]{4,12})\.([1-9]\d{0,9})\.(\d{13})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  const [, roomCode, id, expiry, generation, mac] = match;
  const expiresAt = Number(expiry);
  if (expiresAt <= Date.now() || !timingSafeEqual(sign(token.slice(0, -44)), Buffer.from(mac, "base64url"))) return null;
  return { roomCode, playerId: Number(id), expiresAt, generation };
}
