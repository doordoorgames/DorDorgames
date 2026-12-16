import { Router, type IRouter } from "express";
import { ProcessPaymentBody } from "@workspace/api-zod";
import { checkoutProof, resumeCheckout } from "../lib/checkout-session.js";
import { ACCESS_COOKIE, REFRESH_COOKIE, setSessionCookies, requireHostIdentity } from "../lib/auth.js";
import { checkoutSessions, consumeRateLimit } from "../lib/accounts.js";
import { tokenPack, getPaymentPackage } from "../lib/payment-packages.js";
import { paymentStore, type PaymentOrder } from "../lib/payment-store.js";
import {
  createMyFatoorahPayment,
  getMyFatoorahPayment,
  kwdToFils,
  myFatoorahWebhook,
  paymentResultUrl,
  verifyMyFatoorahWebhookSignature,
  type MyFatoorahPaymentDetails,
} from "../lib/myfatoorah.js";

import { insufficientFunds, issueReceipt, readReceipt } from "../lib/payment-receipt.js";

const router: IRouter = Router();

function publicOrder(order: PaymentOrder) {
  return {
    id: order.id,
    packageId: order.packageId,
    amountFils: order.amountFils,
    currency: order.currency,
    minutes: order.minutes,
    tokens: tokenPack(order.packageId)?.tokens ?? 0,
    status: order.status,
    paymentMethod: order.paymentMethod,
    failureMessage: order.failureMessage,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
  };
}

async function reconcilePayment(
  order: PaymentOrder,
  details: MyFatoorahPaymentDetails,
): Promise<PaymentOrder> {
  if (details.Invoice.Id !== order.invoiceId) {
    throw new Error("MyFatoorah invoice does not match this order");
  }
  const amountFils = kwdToFils(details.Amount.ValueInBaseCurrency);
  if (
    details.Amount.BaseCurrency !== order.currency ||
    amountFils !== order.amountFils
  ) {
    throw new Error("MyFatoorah amount does not match this order");
  }
  const successful =
    details.Invoice.Status === "PAID" &&
    details.Transaction.Status === "SUCCESS";
  if (!successful) {
    if (details.Invoice.Status === "PAID") return order;
    if (details.Transaction.Status === "CANCELED") {
      return paymentStore.markGatewayStatus(order.id, "cancelled");
    }
    if (details.Transaction.Status === "FAILED") {
      return paymentStore.markGatewayStatus(order.id, "failed");
    }
    return order;
  }
  return paymentStore.fulfill({
    orderId: order.id,
    paymentId: details.Transaction.PaymentId,
    paymentMethod: details.Transaction.PaymentMethod,
  });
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
  const selected = process.env.TOKEN_PACKS_ENABLED === "true"
    ? tokenPack(parsed.data.packageId)
    : getPaymentPackage(parsed.data.packageId);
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
    minutes: "minutes" in selected ? selected.minutes : null,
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
      req.log.info({ orderId: order.id, invoiceId: gateway.invoiceId }, "MyFatoorah checkout saved");
    }
    res.set("Cache-Control", "no-store");
    res.status(201).json({
      success: true, orderId: order.id, paymentUrl,
      returnProof: checkoutProof(order.id, req.authSessionId, req.cookies?.[REFRESH_COOKIE]),
    });
  } catch (error) {
    req.log.error({ orderId: order.id, err: error }, "MyFatoorah checkout could not be confirmed");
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

router.post("/checkout/resume", async (req, res) => {
  res.set("Cache-Control", "no-store");
  // Never replace an existing login, even if another account paid in this tab.
  if (req.cookies?.[ACCESS_COOKIE] || req.cookies?.[REFRESH_COOKIE] || req.get("authorization")) {
    return void res.status(204).end();
  }
  const receipt = readReceipt(req.body?.receipt);
  if (!receipt || !req.is("application/json") || !req.get("origin")) return void res.sendStatus(403);
  const limit = await consumeRateLimit("checkout-resume:" + receipt.id, 5, 60);
  if (!limit.allowed) return void res.sendStatus(429);
  const grant = await resumeCheckout(checkoutSessions, receipt.id, req.body?.proof);
  if (!grant) return void res.sendStatus(403);
  setSessionCookies(res, grant);
  res.status(204).end();
});

router.post("/checkout/receipt", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const receipt = readReceipt(req.body?.receipt);
  if (!receipt) return void res.sendStatus(404);
  const result = await paymentStore.receiptStatus(receipt.id);
  if (!result) return void res.sendStatus(404);
  res.json({ ...result, insufficient: result.status === "failed" && receipt.insufficient });
});

router.get("/checkout/callback", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const paymentId =
    typeof req.query.paymentId === "string" ? req.query.paymentId : "";
  if (!paymentId) {
    res.redirect(303, paymentResultUrl());
    return;
  }

  try {
    const details = await getMyFatoorahPayment(paymentId);
    const order = await paymentStore.getByInvoiceId(details.Invoice.Id);
    if (!order) {
      req.log.warn(
        { invoiceId: details.Invoice.Id },
        "Callback received for unknown invoice",
      );
      res.redirect(303, paymentResultUrl());
      return;
    }
    const reconciled = await reconcilePayment(order, details);
    req.log.info(
      { orderId: order.id, status: reconciled.status },
      "MyFatoorah callback reconciled",
    );
    const receipt = issueReceipt(order.id, reconciled.status === "failed" &&
      details.Transaction.Status === "FAILED" && insufficientFunds(details.Transaction.Error));
    res.redirect(303, paymentResultUrl(order.id) + "#receipt=" + receipt);
  } catch (error) {
    req.log.error({ error }, "Unable to reconcile MyFatoorah callback");
    res.redirect(303, paymentResultUrl());
  }
});

router.post("/checkout/webhook", async (req, res) => {
  const parsed = myFatoorahWebhook.safeParse(req.body);
  if (
    !parsed.success ||
    parsed.data.Event.Code !== 1 ||
    parsed.data.Event.Name !== "PAYMENT_STATUS_CHANGED"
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
    const details = await getMyFatoorahPayment(
      parsed.data.Data.Transaction.PaymentId,
    );
    const order = await paymentStore.getByInvoiceId(details.Invoice.Id);
    if (!order) {
      req.log.warn(
        { invoiceId: details.Invoice.Id },
        "Webhook received for unknown invoice",
      );
      res.sendStatus(503);
      return;
    }
    const reconciled = await reconcilePayment(order, details);
    req.log.info(
      { orderId: order.id, status: reconciled.status },
      "MyFatoorah webhook reconciled",
    );
    res.sendStatus(200);
  } catch (error) {
    req.log.error({ error }, "Unable to reconcile MyFatoorah webhook");
    res
      .status(503)
      .json({ error: "Payment verification is temporarily unavailable" });
  }
});

export default router;
