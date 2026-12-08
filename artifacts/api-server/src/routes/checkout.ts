import { Router, type IRouter } from "express";
import { ProcessPaymentBody } from "@workspace/api-zod";
import { requireHostIdentity } from "../lib/auth.js";
import { consumeRateLimit } from "../lib/accounts.js";
import { getPaymentPackage } from "../lib/payment-packages.js";
import { paymentStore, type PaymentOrder } from "../lib/payment-store.js";
import {
  createMyFatoorahPayment,
  myFatoorahWebhook,
  paymentResultUrl,
  verifyMyFatoorahWebhookSignature,
} from "../lib/myfatoorah.js";

import { reconcilePayment } from "../lib/payment-reconciliation.js";
import { admitPaymentCallback, paymentCallbackPeer, processPaymentNotice, validNoticePaymentId, verifyPaymentNotice } from "../lib/payment-notices.js";

import { parseFinancialNotice, storeFinancialNotice } from "../lib/payment-financial-events.js";

const router: IRouter = Router();

function publicOrder(order: PaymentOrder) {
  return {
    id: order.id,
    packageId: order.packageId,
    amountFils: order.amountFils,
    currency: order.currency,
    minutes: order.minutes,
    status: order.status,
    paymentMethod: order.paymentMethod,
    failureMessage: order.failureMessage,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
  };
}

router.post("/checkout/validate-promo", (_req, res) => {
  res.json({
    valid: false,
    free: false,
    message: "Promo codes are unavailable during launch.",
  });
});

router.post("/checkout/pay", requireHostIdentity, async (req, res) => {
  const parsed = ProcessPaymentBody.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: "Choose a valid game pass." });
    return;
  }

  const host = req.hostAccount!;
  const selected = getPaymentPackage(parsed.data.packageId);
  if (!selected) {
    res
      .status(400)
      .json({ success: false, message: "This game pass is unavailable." });
    return;
  }

  const limit = await consumeRateLimit(`payment:${host.id}`, 5, 60);
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSeconds));
    res.status(429).json({
      success: false,
      message: "Too many payment attempts. Please wait a minute.",
    });
    return;
  }

  const order = await paymentStore.beginCheckout({
    hostId: host.id,
    packageId: selected.id,
    amountFils: selected.amountFils,
    minutes: selected.minutes,
  });

  if (order.status === "paid") {
    res.status(409).json({
      success: false,
      message: "This game pass was just paid. Check your balance before starting another checkout.",
    });
    return;
  }

  const expiresAt = order.checkoutExpiresAt;
  if (!expiresAt || expiresAt.getTime() <= Date.now() + 30_000) {
    res.status(409).json({
      success: false,
      message: "Your previous checkout has expired. Check your payment result and try again in a few minutes.",
    });
    return;
  }

  try {
    let paymentUrl = order.checkoutUrl;
    if (!paymentUrl) {
      const gateway = await createMyFatoorahPayment({
        amountFils: order.amountFils,
        orderId: order.id,
        expiresAt,
      });
      await paymentStore.attachInvoice(order.id, gateway.invoiceId, gateway.paymentUrl);
      paymentUrl = gateway.paymentUrl;
      req.log.info({ orderId: order.id }, "MyFatoorah checkout saved");
    }
    res.status(201).json({ success: true, orderId: order.id, paymentUrl });
  } catch {
    req.log.error({ orderId: order.id }, "MyFatoorah checkout could not be confirmed");
    res.status(503).json({
      success: false,
      message: "Checkout could not be confirmed. Try again to resume the same checkout.",
    });
  }
});

router.get(
  "/checkout/payments/:orderId",
  requireHostIdentity,
  async (req, res) => {
    const orderId = Array.isArray(req.params.orderId)
      ? req.params.orderId[0]
      : req.params.orderId;
    res.setHeader("Cache-Control", "no-store");
    if (!orderId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(orderId)) {
      res.status(404).json({ error: "Payment not found" });
      return;
    }
    const order = await paymentStore.getByIdForHost(
      orderId,
      req.hostAccount!.id,
    );
    if (!order) {
      res.status(404).json({ error: "Payment not found" });
      return;
    }
    res.json(publicOrder(order));
  },
);

router.get("/checkout/callback", async (req, res) => {
  const paymentId =
    typeof req.query.paymentId === "string" ? req.query.paymentId : "";
  if (!validNoticePaymentId(paymentId) || !admitPaymentCallback(paymentCallbackPeer(req))) {
    res.redirect(303, paymentResultUrl());
    return;
  }

  try {
    const reconciled = await processPaymentNotice(paymentId, false, async () => {
      const details = await verifyPaymentNotice(paymentId, false);
      const order = await paymentStore.getByInvoiceId(details.Invoice.Id);
      return order ? reconcilePayment(order, details, paymentId) : null;
    });
    if (!reconciled) {
      req.log.warn("Callback received for unknown invoice");
      res.redirect(303, paymentResultUrl());
      return;
    }
    req.log.info(
      { orderId: reconciled.id, status: reconciled.status },
      "MyFatoorah callback reconciled",
    );
    res.redirect(303, paymentResultUrl(reconciled.id));
  } catch {
    req.log.error("Unable to reconcile MyFatoorah callback");
    res.redirect(303, paymentResultUrl());
  }
});

router.post("/checkout/webhook", async (req, res) => {
  const financialNotice = parseFinancialNotice(req.body);
  if (financialNotice) {
    try {
      const recorded = await storeFinancialNotice(financialNotice, req.get("myfatoorah-signature"));
      res.sendStatus(recorded ? 200 : 401);
    } catch {
      res.sendStatus(503);
    }
    return;
  }
  const parsed = myFatoorahWebhook.safeParse(req.body);
  if (
    !parsed.success ||
    parsed.data.Event.Code !== 1 ||
    parsed.data.Event.Name !== "PAYMENT_STATUS_CHANGED" ||
    !validNoticePaymentId(parsed.data.Data.Transaction.PaymentId)
  ) {
    res.status(400).json({ error: "Unsupported webhook" });
    return;
  }
  const signature = req.get("myfatoorah-signature");
  if (!verifyMyFatoorahWebhookSignature(signature, parsed.data)) {
    res.status(401).json({ error: "Invalid webhook signature" });
    return;
  }

  try {
    const paymentId = parsed.data.Data.Transaction.PaymentId;
    const invoiceId = parsed.data.Data.Invoice.Id;
    const reconciled = await processPaymentNotice(JSON.stringify([invoiceId, paymentId]), true, async () => {
      const order = await paymentStore.getByInvoiceId(invoiceId);
      if (!order) return null;
      const details = await verifyPaymentNotice(paymentId, true);
      return reconcilePayment(order, details, paymentId);
    });
    if (!reconciled) {
      req.log.warn("Webhook received for unknown invoice");
      res.sendStatus(503);
      return;
    }
    req.log.info(
      { orderId: reconciled.id, status: reconciled.status },
      "MyFatoorah webhook reconciled",
    );
    res.sendStatus(200);
  } catch {
    req.log.error("Unable to reconcile MyFatoorah webhook");
    res
      .status(503)
      .json({ error: "Payment verification is temporarily unavailable" });
  }
});

export default router;
