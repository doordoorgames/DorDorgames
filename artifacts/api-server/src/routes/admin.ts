import { pool } from "@workspace/db";
import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import {
  AdminLoginBody,
  CreatePromoCodeBody,
  DeletePromoCodeParams,
} from "@workspace/api-zod";
import { store } from "../lib/store";
import { createHmac, timingSafeEqual } from "node:crypto";
import jwt from "jsonwebtoken";

const router: IRouter = Router();

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
const financialAccess = { issuer: "dordor.games", audience: "dordor-financial-reconciliation" } as const;

function financialSigningKey() {
  const secret = process.env.SESSION_SECRET;
  if (!ADMIN_TOKEN || !secret || secret.length < 32) return undefined;
  return createHmac("sha256", secret).update(financialAccess.audience + ":" + ADMIN_TOKEN).digest();
}

function requireFinancialAccess(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("Cache-Control", "no-store");
  const auth = req.get("authorization");
  const key = financialSigningKey();
  if (key && auth?.startsWith("Bearer ") && auth.length < 2048) {
    try {
      const payload = jwt.verify(auth.slice(7), key, {
        ...financialAccess, algorithms: ["HS256"], maxAge: "15m",
      });
      if (typeof payload === "object" && payload.sub === "financial-admin" && typeof payload.exp === "number") {
        next();
        return;
      }
    } catch {
      // Invalid or expired financial access.
    }
  }
  res.status(401).json({ error: "Unauthorized" });
}

function credentialsMatch(actual: string | undefined, expected: string | undefined): boolean {
  if (!actual || !expected) return false;
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const auth = req.headers.authorization;
  if (!ADMIN_TOKEN || !auth || !credentialsMatch(auth, `Bearer ${ADMIN_TOKEN}`)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}

router.post("/admin/login", (req, res) => {
  const body = AdminLoginBody.parse(req.body);
  if (
    ADMIN_TOKEN &&
    credentialsMatch(body.username, ADMIN_USERNAME) &&
    credentialsMatch(body.password, ADMIN_PASSWORD)
  ) {
    req.log.info("Admin logged in");
    const key = financialSigningKey();
    const reconciliationToken = key && jwt.sign({}, key, {
      ...financialAccess, subject: "financial-admin", algorithm: "HS256", expiresIn: "15m",
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({ token: ADMIN_TOKEN, reconciliationToken, success: true });
    return;
  }
  res.status(401).json({ error: "Invalid credentials" });
});

router.get("/admin/stats", requireAdminAuth, (_req, res) => {
  const games = store.games.list();
  const rooms = store.rooms.list();
  const totalGuests = rooms.reduce((sum, r) => sum + r.guests.length, 0);
  res.json({
    totalGames: games.length,
    activeGames: games.filter((g) => g.status === "active").length,
    activeRooms: rooms.length,
    totalGuests,
  });
});

router.get("/admin/promo-codes", requireAdminAuth, (_req, res) => {
  res.json(store.promoCodes.list());
});

router.post("/admin/promo-codes", requireAdminAuth, (req, res) => {
  const body = CreatePromoCodeBody.parse(req.body);
  const pc = store.promoCodes.create({
    code: body.code,
    active: body.active ?? true,
  });
  res.status(201).json(pc);
});

router.delete("/admin/promo-codes/:code", requireAdminAuth, (req, res) => {
  const { code } = DeletePromoCodeParams.parse(req.params);
  const deleted = store.promoCodes.delete(code);
  if (!deleted) {
    res.status(404).json({ error: "Promo code not found" });
    return;
  }
  res.status(204).send();
});

router.get("/admin/payment-reconciliation", requireFinancialAccess, async (req, res) => {
  const orderId = req.query.orderId;
  if (orderId !== undefined && (typeof orderId !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId))) {
    res.status(400).json({ error: "Invalid order ID" });
    return;
  }
  const limitText = req.query.eventLimit ?? "100";
  const cursor = req.query.eventCursor;
  // Keep the database timestamp as text so pagination preserves microseconds.
  const position = typeof cursor === "string" && cursor.length <= 128
    ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\.([0-9a-f]{64})$/.exec(cursor)
    : null;
  const cursorDate = position ? new Date(position[1]) : null;
  if (typeof limitText !== "string" || !/^(?:[1-9]\d?|100)$/.test(limitText) ||
      (cursor !== undefined && (!position || !cursorDate || !Number.isFinite(cursorDate.getTime()) ||
        cursorDate.toISOString().slice(0, 23) !== position[1].slice(0, 23)))) {
    res.status(400).json({ error: "Invalid financial event pagination" });
    return;
  }
  const limit = Number(limitText);
  const [orders, events] = await Promise.all([
    pool.query(`SELECT id, myfatoorah_invoice_id, status, reconciliation_attempts, reconcile_after, created_at,
        reconciliation_last_result, reconcile_lease_until, myfatoorah_invoice_id IS NULL AS requires_operator
      FROM public.payments WHERE
        ($1::uuid IS NOT NULL AND id = $1)
        OR ($1::uuid IS NULL AND status IN ('pending', 'failed', 'cancelled')
          AND (created_at < NOW() - INTERVAL '1 hour' OR reconciliation_last_result IN ('claimed', 'deferred')))
      ORDER BY created_at DESC LIMIT 100`, [orderId ?? null]),
    pool.query<{ cursor: string }>(`SELECT f.kind, f.provider_id, f.provider_status, f.invoice_id, f.payment_id,
      f.reported_base_fils, f.received_at, p.id AS order_id,
      to_char(f.received_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '.' || f.event_hash AS cursor
      FROM public.payment_financial_events f
      LEFT JOIN public.payments p ON p.myfatoorah_invoice_id = f.invoice_id
        AND (f.kind = 'refund' OR p.myfatoorah_payment_id = f.payment_id)
      WHERE ${orderId ? `f.invoice_id = (SELECT myfatoorah_invoice_id FROM public.payments WHERE id = $1)
        AND p.id = $1` : "$1::uuid IS NULL"}
        AND ($2::timestamptz IS NULL OR (f.received_at, f.event_hash) < ($2, $3::text))
      ORDER BY f.received_at DESC, f.event_hash DESC LIMIT $4`, [orderId ?? null, position?.[1] ?? null, position?.[2] ?? null, limit + 1]),
  ]);
  const page = events.rows.slice(0, limit);
  res.json({
    orders: orders.rows,
    financialEvents: page.map(({ cursor: _cursor, ...event }) => event),
    nextEventCursor: events.rows.length > limit ? page[page.length - 1].cursor : null,
  });
});

export default router;
