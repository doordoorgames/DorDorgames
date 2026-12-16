import { createHmac, timingSafeEqual } from "node:crypto";

const lifetime = 15 * 60_000;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function signature(payload: string) {
  const secret = process.env.MYFATOORAH_API_TOKEN?.trim();
  if (!secret) throw new Error("Payment configuration unavailable");
  return createHmac("sha256", secret).update("dordor:receipt:v1:" + payload).digest("base64url");
}

export function insufficientFunds(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { Code, Message: message } = error as { Code?: unknown; Message?: unknown };
  if (Code === "MF004") return true;
  if (Code === "MF002") return false;
  return typeof message === "string" &&
    /^(?:insufficient (?:funds|balance)|not sufficient funds|الرصيد غير كاف[ٍي]?)[.!]?$/iu.test(message.trim());
}

export function issueReceipt(orderId: string, insufficient: boolean, now = Date.now()) {
  const payload = [orderId, now + lifetime, insufficient ? "1" : "0"].join(".");
  return payload + "." + signature(payload);
}

export function readReceipt(value: unknown, now = Date.now()) {
  if (typeof value !== "string" || value.length > 120) return null;
  const parts = value.split(".");
  const [id, expires, reason, mac] = parts;
  if (parts.length !== 4 || !id || !uuid.test(id) || !expires || !/^\d{13}$/.test(expires)
    || Number(expires) <= now || Number(expires) > now + lifetime
    || (reason !== "0" && reason !== "1") || !mac || !/^[\w-]{43}$/.test(mac)) return null;
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(signature(parts.slice(0,3).join("."))))) return null;
  return { id, insufficient: reason === "1" };
}
