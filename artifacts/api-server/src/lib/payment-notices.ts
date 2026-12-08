import { isIP } from "node:net";
import { json, type Request, type RequestHandler } from "express";
import { getMyFatoorahPayment, type MyFatoorahPaymentDetails } from "./myfatoorah.js";

const inFlight = new Map<string, Promise<MyFatoorahPaymentDetails>>();
const callbackCounts = new Map<string, number>();
let windowEnds = 0;
let callbackCount = 0;

const paymentIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
export const validNoticePaymentId = (id: string) => paymentIdPattern.test(id);

const parseWebhookJson = json({ limit: "16kb", inflate: false });
export const paymentWebhookBody: RequestHandler = (req, res, next) => {
  if (!req.is("application/json")) {
    res.status(415).json({ error: "Expected a JSON webhook" });
    return;
  }
  parseWebhookJson(req, res, (error?: { status?: number }) => {
    if (!error) { next(); return; }
    const status = error.status === 413 ? 413 : error.status === 415 ? 415 : 400;
    res.status(status).json({ error: status === 413 ? "Webhook body too large" : "Invalid webhook body" });
  });
};

function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
}

export function paymentCallbackPeer(req: Pick<Request, "socket" | "get">): string {
  const peer = normalizeIp(req.socket.remoteAddress ?? "unknown");
  // Express's hop-count trust does not authorize a direct socket to supply an IP.
  const trusted = process.env.PAYMENT_CALLBACK_TRUSTED_PROXY_IPS?.split(",").map(value => normalizeIp(value.trim()));
  if (isIP(peer) && trusted?.includes(peer)) {
    const edgeIp = normalizeIp(req.get("x-real-ip")?.trim() ?? "");
    if (isIP(edgeIp)) return edgeIp;
  }
  return peer;
}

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

type NoticeJob = { result: Promise<unknown>; waiters: number };
const callbackJobs = new Map<string, NoticeJob>();
const webhookJobs = new Map<string, NoticeJob>();

// Bound the complete lookup/reconciliation pipeline, including DB work that
// follows the provider response. Keep independent capacity for signed notices.
export async function processPaymentNotice<T>(
  key: string, signed: boolean, action: () => Promise<T>,
): Promise<T> {
  const jobs = signed ? webhookJobs : callbackJobs;
  let job = jobs.get(key);
  if (!job) {
    if (jobs.size >= 2) throw new Error("Payment notice busy");
    job = { result: Promise.resolve().then(action).finally(() => { jobs.delete(key); }), waiters: 0 };
    jobs.set(key, job);
  }
  if (job.waiters >= 16) throw new Error("Payment notice busy");
  job.waiters++;
  try {
    return await job.result as T;
  } finally {
    job.waiters--;
  }
}
