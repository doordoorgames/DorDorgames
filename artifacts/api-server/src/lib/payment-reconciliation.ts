import { paymentStore, type PaymentOrder } from "./payment-store.js";
import { kwdToFils, type MyFatoorahPaymentDetails } from "./myfatoorah.js";

export async function reconcilePayment(
  order: PaymentOrder,
  details: MyFatoorahPaymentDetails,
  paymentId: string,
): Promise<PaymentOrder> {
  if (!paymentId || details.Transaction.PaymentId !== paymentId) {
    throw new Error("MyFatoorah payment ID mismatch");
  }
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
