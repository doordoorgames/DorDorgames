import { pool } from "@workspace/db";
import { logger } from "./logger.js";
import { findPaidInvoiceTransaction, getMyFatoorahPayment } from "./myfatoorah.js";
import { reconcilePayment } from "./payment-reconciliation.js";
import { paymentStore } from "./payment-store.js";

export async function recoverPendingPayment(): Promise<void> {
  // Claim a single invoice and persist its next attempt before calling the provider.
  const result = await pool.query<{ myfatoorah_invoice_id: string; id: string }>(
    `WITH due AS (
       SELECT id FROM public.payments
       WHERE status IN ('pending', 'failed', 'cancelled')
         AND myfatoorah_invoice_id IS NOT NULL AND reconcile_after <= NOW()
       ORDER BY reconcile_after, id LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE public.payments p
       SET reconciliation_attempts = LEAST(reconciliation_attempts + 1, 12),
           reconcile_after = NOW() + (
             LEAST(21600, 90 * POWER(2, reconciliation_attempts)) + RANDOM() * 30
           ) * INTERVAL '1 second'
     FROM due WHERE p.id = due.id
     RETURNING p.id, p.myfatoorah_invoice_id`,
  );
  const claimed = result.rows[0];
  if (!claimed) return;
  try {
    const paymentId = await findPaidInvoiceTransaction(claimed.myfatoorah_invoice_id);
    if (!paymentId) return;
    const order = await paymentStore.getByInvoiceId(claimed.myfatoorah_invoice_id);
    if (!order || order.status === "paid") return;
    await reconcilePayment(order, await getMyFatoorahPayment(paymentId), paymentId);
  } catch {
    logger.warn({ orderId: claimed.id }, "Payment reconciliation deferred");
  }
}

export function startPaymentRecovery(): () => Promise<void> {
  if (process.env.MYFATOORAH_INVOICE_RECOVERY !== "true") return async () => {};
  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (running) return;
    running = recoverPendingPayment()
      .catch(() => { logger.error("Payment reconciliation queue unavailable"); })
      .finally(() => { running = undefined; });
  }, 5_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
