import { pool } from "@workspace/db";
import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import {
  AdminLoginBody,
  CreatePromoCodeBody,
  DeletePromoCodeParams,
} from "@workspace/api-zod";
import { store } from "../lib/store";
import { timingSafeEqual } from "node:crypto";

const router: IRouter = Router();

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? "admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN;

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
    res.json({ token: ADMIN_TOKEN, success: true });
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

router.get("/admin/payment-reconciliation", requireAdminAuth, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const orderId = req.query.orderId;
  if (orderId !== undefined && (typeof orderId !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId))) {
    res.status(400).json({ error: "Invalid order ID" });
    return;
  }
  const [orders, events] = await Promise.all([
    pool.query(`SELECT id, myfatoorah_invoice_id, status, reconciliation_attempts, reconcile_after, created_at,
        reconciliation_last_result, reconcile_lease_until, myfatoorah_invoice_id IS NULL AS requires_operator
      FROM public.payments WHERE
        ($1::uuid IS NOT NULL AND id = $1)
        OR ($1::uuid IS NULL AND status IN ('pending', 'failed', 'cancelled')
          AND (created_at < NOW() - INTERVAL '1 hour' OR reconciliation_last_result IN ('claimed', 'deferred')))
      ORDER BY created_at DESC LIMIT 100`, [orderId ?? null]),
    pool.query(`SELECT f.kind, f.provider_id, f.provider_status, f.invoice_id, f.payment_id,
      f.reported_base_fils, f.received_at, p.id AS order_id
      FROM public.payment_financial_events f LEFT JOIN public.payments p ON p.myfatoorah_invoice_id = f.invoice_id
      ORDER BY f.received_at DESC LIMIT 100`),
  ]);
  res.json({ orders: orders.rows, financialEvents: events.rows });
});

export default router;
