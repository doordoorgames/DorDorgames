import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

test("isolated PostgreSQL serializes credit, debit, profile and password writes", async () => {
  const address = new URL(process.env.PHASE1_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(address.hostname));
  assert.match(address.pathname, /^\/dordor_phase1_test(?:_[a-z0-9_]+)?$/);
  process.env.DATABASE_URL = address.href;
  const { pool, ensureDatabaseSchema } = await import("@workspace/db");
  const { store } = await import("./store.js");
  const { paymentStore } = await import("./payment-store.js");
  const { hasActiveSession } = await import("./session-time.js");
  const id = randomUUID();
  const paymentId = randomUUID();
  try {
    await ensureDatabaseSchema();
    await pool.query(
      "INSERT INTO public.hosts (id, full_name, email, phone, password_hash, remaining_minutes) VALUES ($1, 'Before', $2, $3, 'before', 240)",
      [id, `${id}@example.invalid`, id],
    );
    const order = await paymentStore.beginCheckout({ hostId: id, packageId: "fixture", amountFils: 1000, minutes: 60 });
    const event = { orderId: order.id, paymentId, paymentMethod: "fixture" };
    const [, , , changed] = await Promise.all([
      paymentStore.fulfill(event),
      paymentStore.fulfill(event),
      store.hosts.updateProfile(id, "After"),
      store.hosts.updatePassword(id, "before", "after"),
      store.hosts.activatePaidSession(id),
      store.hosts.activatePaidSession(id),
    ]);
    assert.equal(changed, true);
    assert.equal(await store.hosts.updatePassword(id, "before", "stale"), false);
    assert.equal(await paymentStore.getByIdForHost(order.id, randomUUID()), undefined);
    const host = await store.hosts.get(id);
    assert.equal(host?.remainingMinutes, 120);
    assert.equal(host?.fullName, "After");
    assert.equal(host?.passwordHash, "after");
    assert.ok(host && hasActiveSession(host));
    await pool.query("UPDATE public.hosts SET active_session_ends_at = NOW() - INTERVAL '1 second', permanent_test_access = TRUE WHERE id = $1", [id]);
    const permanent = await store.hosts.activatePaidSession(id);
    assert.equal(permanent?.remainingMinutes, 120);
    assert.ok(permanent && hasActiveSession(permanent));
    await pool.query("UPDATE public.hosts SET permanent_test_access = FALSE, remaining_minutes = 0 WHERE id = $1", [id]);
    const expired = await store.hosts.activatePaidSession(id);
    assert.ok(expired && !hasActiveSession(expired));

    const recoverable = await paymentStore.beginCheckout({ hostId: id, packageId: "missed-notices", amountFils: 1000, minutes: 30 });
    await paymentStore.attachInvoice(recoverable.id, "phase1-invoice", "https://example.invalid/checkout");
    const makeDue = () => pool.query("UPDATE public.payments SET reconcile_after = NOW() WHERE id = $1", [recoverable.id]);
    const { recoverPendingPayment } = await import("./payment-recovery.js");
    Object.assign(process.env, {
      MYFATOORAH_API_TOKEN: "fixture-token",
      MYFATOORAH_API_BASE_URL: "https://provider.example.invalid",
      PAYMENT_APP_URL: "https://app.example.invalid",
      PAYMENT_API_URL: "https://api.example.invalid",
    });
    const originalFetch = globalThis.fetch;
    let calls = 0;
    let available = false;
    let amount = "2";
    globalThis.fetch = async (url) => {
      calls++;
      assert.match(String(url), /^https:\/\/provider\.example\.invalid\//);
      if (!available) throw new Error("Fixture provider offline");
      if (String(url).endsWith("/v2/GetPaymentStatus")) {
        return Response.json({ IsSuccess: true, Data: { InvoiceId: "phase1-invoice", InvoiceStatus: "Paid",
          InvoiceTransactions: [{ TransactionStatus: "Success", PaymentId: "recovered" }] } });
      }
      return Response.json({ IsSuccess: true, Data: { Invoice: { Id: "phase1-invoice", Status: "PAID" },
        Transaction: { PaymentId: "recovered", Status: "SUCCESS" },
        Amount: { BaseCurrency: "KWD", ValueInBaseCurrency: amount } } });
    };
    try {
      await makeDue();
      await Promise.all([recoverPendingPayment(), recoverPendingPayment()]);
      assert.equal(calls, 1);
      assert.equal((await paymentStore.getByIdForHost(recoverable.id, id))?.status, "pending");
      available = true;
      await makeDue();
      await recoverPendingPayment();
      assert.equal((await paymentStore.getByIdForHost(recoverable.id, id))?.status, "pending");
      amount = "1";
      await makeDue();
      await Promise.all([recoverPendingPayment(), recoverPendingPayment()]);
      assert.equal((await paymentStore.getByIdForHost(recoverable.id, id))?.status, "paid");
      assert.equal((await store.hosts.get(id))?.remainingMinutes, 30);
    } finally {
      globalThis.fetch = originalFetch;
    }
  } finally {
    await pool.query("DELETE FROM public.payments WHERE host_id = $1", [id]);
    await pool.query("DELETE FROM public.hosts WHERE id = $1", [id]);
    await pool.end();
  }
});
