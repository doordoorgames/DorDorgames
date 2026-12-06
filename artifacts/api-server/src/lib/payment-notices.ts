import { getMyFatoorahPayment, type MyFatoorahPaymentDetails } from "./myfatoorah.js";

const inFlight = new Map<string, Promise<MyFatoorahPaymentDetails>>();
const callbackCounts = new Map<string, number>();
let windowEnds = 0;
let callbackCount = 0;

export function admitPaymentCallback(ip: string): boolean {
  const now = Date.now();
  if (now >= windowEnds) {
    windowEnds = now + 60_000;
    callbackCounts.clear();
    callbackCount = 0;
  }
  const count = callbackCounts.get(ip) ?? 0;
  if (callbackCount >= 120 || count >= 20) return false;
  callbackCounts.set(ip, count + 1);
  callbackCount++;
  return true;
}

export async function verifyPaymentNotice(paymentId: string, signed: boolean) {
  const existing = inFlight.get(paymentId);
  if (existing) return existing;
  // Reserve capacity for authenticated notifications during a callback burst.
  if (inFlight.size >= (signed ? 8 : 4)) throw new Error("Payment verification busy");
  const result = getMyFatoorahPayment(paymentId).finally(() => inFlight.delete(paymentId));
  inFlight.set(paymentId, result);
  return result;
}
