import { createHash } from "node:crypto";
import { pool } from "@workspace/db";
import { z } from "zod";
import { kwdToFils, verifyMyFatoorahSignedFields } from "./myfatoorah.js";

const identifier = z.union([z.string(), z.number()]).transform(String)
  .pipe(z.string().regex(/^[A-Za-z0-9_-]{1,128}$/));
const state = z.string().regex(/^[A-Z_]{1,40}$/);
const refund = z.object({
  Refund: z.object({ Id: identifier, Status: state }),
  Amount: z.object({ ValueInBaseCurrency: z.string() }),
  ReferencedInvoice: z.object({ Id: identifier }),
});
const dispute = z.object({
  Dispute: z.object({ DisputeTransactionId: identifier, Status: state }),
  Invoice: z.object({ Id: identifier, Status: state, ExternalIdentifier: identifier.or(z.literal("")).nullish() }),
  Transaction: z.object({ Status: state, PaymentId: identifier }),
});
const envelope = z.object({ Event: z.object({ Code: z.number(), Name: z.string() }), Data: z.unknown() });

export function parseFinancialNotice(body: unknown) {
  const event = envelope.safeParse(body);
  if (!event.success) return undefined;
  const { Event, Data } = event.data;
  if (Event.Code === 2 && Event.Name === "REFUND_STATUS_CHANGED") {
    const result = refund.safeParse(Data);
    if (!result.success) return undefined;
    const { Refund, Amount, ReferencedInvoice } = result.data;
    const fils = kwdToFils(Amount.ValueInBaseCurrency);
    if (fils === null || fils <= 0 || fils > 2_147_483_647) return undefined;
    return {
      kind: "refund", providerId: Refund.Id, status: Refund.Status,
      invoiceId: ReferencedInvoice.Id, paymentId: null, fils,
      signed: [
        `Refund.Id=${Refund.Id}`, `Refund.Status=${Refund.Status}`,
        `Amount.ValueInBaseCurrency=${Amount.ValueInBaseCurrency}`, `ReferencedInvoice.Id=${ReferencedInvoice.Id}`,
      ].join(","),
    };
  }
  if (Event.Code === 6 && Event.Name === "DISPUTE_STATUS_CHANGED") {
    const result = dispute.safeParse(Data);
    if (!result.success) return undefined;
    const { Dispute, Invoice, Transaction } = result.data;
    return {
      kind: "dispute", providerId: Dispute.DisputeTransactionId, status: Dispute.Status,
      invoiceId: Invoice.Id, paymentId: Transaction.PaymentId, fils: null,
      signed: [
        `Dispute.DisputeTransactionId=${Dispute.DisputeTransactionId}`, `Dispute.Status=${Dispute.Status}`,
        `Invoice.Id=${Invoice.Id}`, `Invoice.Status=${Invoice.Status}`,
        `Transaction.Status=${Transaction.Status}`, `Transaction.PaymentId=${Transaction.PaymentId}`,
        `Invoice.ExternalIdentifier=${Invoice.ExternalIdentifier ?? ""}`,
      ].join(","),
    };
  }
  return undefined;
}

export async function storeFinancialNotice(
  notice: NonNullable<ReturnType<typeof parseFinancialNotice>>,
  signature: string | undefined,
): Promise<boolean> {
  if (!verifyMyFatoorahSignedFields(signature, notice.signed)) return false;
  // Keep only signed fields, with no irreversible entitlement changes.
  await pool.query(
    `INSERT INTO public.payment_financial_events
      (event_hash, kind, provider_id, provider_status, invoice_id, payment_id, reported_base_fils)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (event_hash) DO NOTHING`,
    [createHash("sha256").update(notice.signed).digest("hex"), notice.kind, notice.providerId,
      notice.status, notice.invoiceId, notice.paymentId, notice.fils],
  );
  return true;
}
