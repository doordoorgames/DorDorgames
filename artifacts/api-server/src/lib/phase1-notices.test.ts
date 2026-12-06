import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { admitPaymentCallback, verifyPaymentNotice } from "./payment-notices.js";
import { parseFinancialNotice } from "./payment-financial-events.js";
import { verifyMyFatoorahSignedFields } from "./myfatoorah.js";

test("callback verification shares identical requests and preserves signed capacity", async () => {
  Object.assign(process.env, {
    MYFATOORAH_API_TOKEN: "fixture",
    MYFATOORAH_API_BASE_URL: "https://provider.example.invalid",
    PAYMENT_APP_URL: "https://app.example.invalid",
    PAYMENT_API_URL: "https://api.example.invalid",
  });
  const fetchBefore = globalThis.fetch;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  globalThis.fetch = async (_url, options) => {
    calls++;
    assert.ok(options?.signal instanceof AbortSignal);
    await waiting;
    return Response.json({ IsSuccess: true, Data: {
      Invoice: { Id: "invoice", Status: "PAID" },
      Transaction: { Status: "SUCCESS", PaymentId: "fixture" },
      Amount: { BaseCurrency: "KWD", ValueInBaseCurrency: "1" },
    } });
  };
  const pending = ["one", "one", "two", "three", "four"].map((id) => verifyPaymentNotice(id, false));
  try {
    assert.equal(calls, 4);
    await assert.rejects(verifyPaymentNotice("another", false), /busy/);
    pending.push(verifyPaymentNotice("signed", true));
    assert.equal(calls, 5);
    for (let count = 0; count < 20; count++) assert.equal(admitPaymentCallback("fixture-ip"), true);
    assert.equal(admitPaymentCallback("fixture-ip"), false);
    assert.equal(admitPaymentCallback("other-fixture"), true);
  } finally {
    release();
    await Promise.allSettled(pending);
    globalThis.fetch = fetchBefore;
  }
});

test("refund audit uses signed fields and ignores unrelated payload fields", () => {
  process.env.MYFATOORAH_WEBHOOK_SECRET = "fixture-secret";
  const notice = parseFinancialNotice({
    Event: { Code: 2, Name: "REFUND_STATUS_CHANGED" },
    Data: { Refund: { Id: "refund-1", Status: "REFUNDED" }, Amount: { ValueInBaseCurrency: "1.500" },
      ReferencedInvoice: { Id: "invoice-1" }, ignoredField: "fixture" },
  });
  assert.ok(notice);
  const fields = "Refund.Id=refund-1,Refund.Status=REFUNDED,Amount.ValueInBaseCurrency=1.500,ReferencedInvoice.Id=invoice-1";
  const signature = createHmac("sha256", "fixture-secret").update(fields).digest("base64");
  assert.equal(notice.fils, 1500);
  assert.equal(verifyMyFatoorahSignedFields(signature, notice.signed), true);
  assert.equal(verifyMyFatoorahSignedFields("invalid", notice.signed), false);
});
