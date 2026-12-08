import { randomUUID } from "node:crypto";
import { pool } from "@workspace/db";
import { logger } from "./logger.js";
import { findPaidInvoiceTransaction, getMyFatoorahPayment } from "./myfatoorah.js";
import { reconcilePayment } from "./payment-reconciliation.js";
import { paymentStore } from "./payment-store.js";

export async function recoverPendingPayment(): Promise<void> {
  // Serialize slot allocation across API processes, then release the connection
  // before contacting the provider. The durable lease also covers process death.
  const token = randomUUID();
  const client = await pool.connect();
  let claimed: { myfatoorah_invoice_id: string; id: string } | undefined;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(1800352117)");
    const result = await client.query<{ myfatoorah_invoice_id: string; id: string }>(
      `WITH due AS (
         SELECT id FROM public.payments
         WHERE status IN ('pending', 'failed', 'cancelled')
           AND myfatoorah_invoice_id IS NOT NULL AND reconcile_after <= statement_timestamp()
           AND (reconcile_lease_until IS NULL OR reconcile_lease_until <= statement_timestamp())
           AND (SELECT count(*) FROM public.payments WHERE reconcile_lease_until > statement_timestamp()) < 2
         ORDER BY reconcile_after, id LIMIT 1 FOR UPDATE SKIP LOCKED
       )
       UPDATE public.payments p
         SET reconciliation_attempts = LEAST(reconciliation_attempts + 1, 12),
             reconcile_lease_until = statement_timestamp() + INTERVAL '45 seconds',
             reconcile_lease_token = $1,
             reconciliation_last_result = 'claimed',
             reconcile_after = statement_timestamp() + (
               LEAST(21600, 90 * POWER(2, reconciliation_attempts)) + RANDOM() * 30
             ) * INTERVAL '1 second'
       FROM due WHERE p.id = due.id
       RETURNING p.id, p.myfatoorah_invoice_id`,
      [token],
    );
    claimed = result.rows[0];
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  if (!claimed) return;
  let outcome = "deferred";
  const signal = AbortSignal.timeout(20_000);
  try {
    const paymentId = await findPaidInvoiceTransaction(claimed.myfatoorah_invoice_id, signal);
    if (!paymentId) {
      outcome = "awaiting_payment";
      return;
    }
    const order = await paymentStore.getByInvoiceId(claimed.myfatoorah_invoice_id);
    if (!order || order.id !== claimed.id) return;
    const verified = order.status === "paid"
      ? order
      : await reconcilePayment(order, await getMyFatoorahPayment(paymentId, signal), paymentId);
    outcome = verified.status === "paid" ? "paid" : "awaiting_payment";
  } catch {
    logger.warn({ orderId: claimed.id }, "Payment reconciliation deferred");
  } finally {
    await pool.query(
      `UPDATE public.payments SET reconcile_lease_until = NULL, reconcile_lease_token = NULL,
         reconciliation_last_result = $3
       WHERE id = $1 AND reconcile_lease_token = $2`,
      [claimed.id, token, outcome],
    );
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
