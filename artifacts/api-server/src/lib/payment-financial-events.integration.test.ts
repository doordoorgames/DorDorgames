import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import type { Server } from "node:http";
import cookieParser from "cookie-parser";
import express from "express";
import pino from "pino";

const adminPassword = "fixture-financial-admin-password";
const webhookSecret = "fixture-financial-signature-secret";
const privateMarker = "fixture-sensitive-card-or-customer-data";
const originalFetch = globalThis.fetch;

async function start() {
  const url = new URL(process.env.PHASE1_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["127.0.0.1", "[::1]", "localhost"].includes(url.hostname));
  assert.equal(url.pathname, "/dordor_phase1_test_pay03");
  Object.assign(process.env, {
    DATABASE_URL: url.href, ADMIN_USERNAME: "fixture-admin", ADMIN_PASSWORD: adminPassword,
    ADMIN_TOKEN: "fixture-legacy-token", SESSION_SECRET: "fixture-customer-session-secret-at-least-32",
    MYFATOORAH_WEBHOOK_SECRET: webhookSecret, MYFATOORAH_API_TOKEN: "fixture-provider-token",
    MYFATOORAH_API_BASE_URL: "https://provider.example.invalid",
    PAYMENT_APP_URL: "https://app.example.invalid", PAYMENT_API_URL: "https://api.example.invalid",
  });
  const { pool, ensureDatabaseSchema } = await import("@workspace/db");
  const { paymentWebhookBody } = await import("./payment-notices.js");
  const { default: checkout } = await import("../routes/checkout.js");
  const { default: admin } = await import("../routes/admin.js");
  await ensureDatabaseSchema();
  const logs: string[] = [];
  const logger = pino({}, { write: line => { logs.push(line); } });
  const api = express();
  api.use(cookieParser(), (req, res, next) => {
    req.log = logger;
    if (req.get("fixture-drop") === "yes") {
      const sendStatus = res.sendStatus.bind(res);
      res.sendStatus = status => {
        if (status === 200) { res.destroy(); return res; }
        return sendStatus(status);
      };
    }
    next();
  });
  api.post("/api/checkout/webhook", paymentWebhookBody);
  api.use(express.json());
  api.use("/api", checkout, admin);
  const server: Server = api.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    pool, logs, origin: "http://127.0.0.1:" + address.port,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await pool.end();
    },
  };
}

if (process.env.PAY03_FIXTURE_CHILD === "1") {
  globalThis.fetch = async () => { throw new Error("The replay-only API fixture cannot call external HTTP"); };
  void start().then(fixture => {
    process.once("message", () => {
      void fixture.close().then(() => process.disconnect?.()).catch(error => { console.error(error); process.exitCode = 1; });
    });
    process.send?.(fixture.origin);
  }).catch(error => { console.error(error); process.exitCode = 1; process.disconnect?.(); });
} else {
  test("PAY-03 refund and dispute audit security on isolated PostgreSQL", { timeout: 35000 }, async () => {
    const fixture = await start();
    const { pool, origin } = fixture;
    const { paymentStore } = await import("./payment-store.js");
    const { createSession } = await import("./accounts.js");
    const { ACCESS_COOKIE, signAccessToken } = await import("./auth.js");
    const [one, two, test99] = [randomUUID(), randomUUID(), randomUUID()];
    const [invoiceOne, invoiceTwo] = [randomUUID(), randomUUID()];
    const [paymentOne, paymentTwo] = [randomUUID(), randomUUID()];
    let providerCalls = 0;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://provider.example.invalid");
      providerCalls++;
      if (url.pathname === "/v3/payments") {
        assert.equal(init?.method, "POST");
        assert.ok(new Headers(init.headers).get("Idempotency-Key"));
        return Response.json({ IsSuccess: true, Data: { InvoiceId: invoiceOne, PaymentURL: "https://fixture.example.invalid/pay" } });
      }
      assert.equal(url.pathname, "/v3/payments/" + paymentOne);
      return Response.json({ IsSuccess: true, Data: {
        Invoice: { Id: invoiceOne, Status: "PAID" }, Transaction: { Status: "SUCCESS", PaymentId: paymentOne },
        Amount: { BaseCurrency: "KWD", ValueInBaseCurrency: "2" },
      } });
    };
    const count = async () => (await pool.query("SELECT count(*)::int AS n FROM public.payment_financial_events")).rows[0].n;
    const state = async () => (await pool.query(
      "SELECT id, remaining_minutes, permanent_test_access FROM public.hosts WHERE id = ANY($1::uuid[]) ORDER BY id", [[one, two, test99]],
    )).rows;
    const sign = (fields: string) => createHmac("sha256", webhookSecret).update(fields).digest("base64");
    const refund = (id: string, amount: string, invoice = invoiceOne, status = "REFUNDED") => ({
      body: { Event: { Code: 2, Name: "REFUND_STATUS_CHANGED", Reference: privateMarker },
        Data: { Refund: { Id: id, Status: status, VendorComment: privateMarker },
          Amount: { ValueInBaseCurrency: amount }, ReferencedInvoice: { Id: invoice, PaymentMethod: privateMarker } } },
      sig: sign("Refund.Id=" + id + ",Refund.Status=" + status + ",Amount.ValueInBaseCurrency=" + amount + ",ReferencedInvoice.Id=" + invoice),
    });
    const dispute = (id: number, invoice = invoiceOne, payment = paymentOne, status = "PENDING", external = "") => ({
      body: { Event: { Code: 6, Name: "DISPUTE_STATUS_CHANGED" },
        Data: { Dispute: { DisputeTransactionId: id, Status: status }, Invoice: { Id: invoice, Status: "PAID", ExternalIdentifier: external },
          Transaction: { PaymentId: payment, Status: "SUCCESS", Card: { Number: privateMarker } }, Customer: { Email: privateMarker } } },
      sig: sign("Dispute.DisputeTransactionId=" + id + ",Dispute.Status=" + status + ",Invoice.Id=" + invoice +
        ",Invoice.Status=PAID,Transaction.Status=SUCCESS,Transaction.PaymentId=" + payment + ",Invoice.ExternalIdentifier=" + external),
    });
    const send = (event: { body: unknown; sig?: string }, options: { origin?: string; drop?: boolean } = {}) =>
      originalFetch((options.origin ?? origin) + "/api/checkout/webhook", {
        method: "POST", headers: { "Content-Type": "application/json",
          ...(event.sig ? { "myfatoorah-signature": event.sig } : {}), ...(options.drop ? { "fixture-drop": "yes" } : {}) },
        body: JSON.stringify(event.body),
      });
    const reconcile = (token?: string, query = "") => originalFetch(origin + "/api/admin/payment-reconciliation" + query, {
      headers: token ? { Authorization: "Bearer " + token } : {},
    });
    const login = () => originalFetch(origin + "/api/admin/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: adminPassword }),
    });
    const runId = randomUUID();
    let child: ReturnType<typeof spawn> | undefined;
    const startChild = async () => {
      child = spawn(process.execPath, [process.argv[1]], {
        env: { ...process.env, PAY03_FIXTURE_CHILD: "1" }, stdio: ["ignore", "ignore", "inherit", "ipc"], windowsHide: true,
      });
      const [childOrigin] = await once(child, "message", { signal: AbortSignal.timeout(10000) });
      assert.equal(typeof childOrigin, "string");
      return childOrigin as string;
    };
    const stopChild = async () => {
      if (!child?.connected) return;
      const done = once(child, "exit");
      child.send("stop");
      assert.deepEqual(await done, [0, null]);
      child = undefined;
    };
    try {
      await pool.query("TRUNCATE public.payment_financial_events");
      for (const id of [one, two, test99]) {
        await pool.query(`INSERT INTO public.hosts(id, full_name, email, phone, password_hash, remaining_minutes, permanent_test_access)
          VALUES ($1, 'Fixture', $2, $3, 'fixture', 0, $4)`, [id, id + "@example.invalid", id, id === test99]);
      }
      const session = await createSession(one, "host", undefined);
      const customerToken = signAccessToken(one, "host", session.sessionId);
      const checkedOut = await originalFetch(origin + "/api/checkout/pay", {
        method: "POST", headers: { "Content-Type": "application/json", Cookie: ACCESS_COOKIE + "=" + customerToken },
        body: JSON.stringify({ packageId: "starter" }),
      });
      assert.equal(checkedOut.status, 201);
      const { orderId } = await checkedOut.json() as { orderId: string };
      const paidCallback = await originalFetch(origin + "/api/checkout/callback?paymentId=" + paymentOne, { redirect: "manual" });
      assert.equal(paidCallback.status, 303);
      assert.ok(paidCallback.headers.get("location")?.endsWith(orderId));
      const paid = await paymentStore.getByIdForHost(orderId, one);
      assert.equal(paid?.status, "paid");
      const second = await paymentStore.beginCheckout({ hostId: two, packageId: runId, amountFils: 1000, minutes: 30 });
      await paymentStore.attachInvoice(second.id, invoiceTwo, "https://fixture.example.invalid");
      await paymentStore.fulfill({ orderId: second.id, paymentId: paymentTwo, paymentMethod: "fixture" });
      const originalState = await state();
      assert.equal(originalState.find(account => account.id === one)?.remaining_minutes, 120);
      assert.equal(originalState.find(account => account.id === test99)?.permanent_test_access, true);

      const partial = refund(runId, "0.500");
      const forged = refund(runId, "1.500");
      assert.equal((await send({ body: partial.body })).status, 401);
      assert.equal((await send({ ...partial, sig: "invalid" })).status, 401);
      assert.equal((await send({ body: forged.body, sig: partial.sig })).status, 401);
      assert.equal((await send({ ...dispute(2), sig: dispute(1).sig })).status, 401);
      assert.equal((await send(refund(runId, "3000000"))).status, 400);
      const malformed = await originalFetch(origin + "/api/checkout/webhook", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad:" + privateMarker,
      });
      assert.equal(malformed.status, 400);
      assert.ok(!(await malformed.text()).includes(privateMarker));
      assert.equal((await send({ body: { contents: privateMarker.repeat(2048) }, sig: partial.sig })).status, 413);
      assert.equal(await count(), 0);

      const concurrent = await Promise.all(Array.from({ length: 8 }, () => send(partial)));
      assert.ok(concurrent.every(response => response.status === 200));
      assert.equal(await count(), 1);
      const modifiedUnsigned = structuredClone(partial);
      modifiedUnsigned.body.Event.Reference = "different-unsigned-reference";
      assert.equal((await send(modifiedUnsigned)).status, 200);
      assert.equal(await count(), 1);
      assert.equal((await send(refund(randomUUID(), "2"))).status, 200);
      assert.equal((await send(refund(runId, "0.500", invoiceOne, "CANCELED"))).status, 200);
      assert.equal((await send(partial)).status, 200);
      assert.equal(await count(), 3);

      const closed = dispute(12102, invoiceOne, paymentOne, "CLOSED");
      const pending = dispute(12102);
      assert.equal((await send(closed)).status, 200);
      assert.equal((await send(pending)).status, 200);
      assert.equal((await send(dispute(12103, invoiceOne, paymentTwo))).status, 200);
      assert.equal((await send(dispute(12104, invoiceOne, randomUUID()))).status, 200);
      assert.equal((await send(refund(randomUUID(), "1", randomUUID()))).status, 200);
      assert.equal((await send(dispute(12105, randomUUID(), paymentOne))).status, 200);
      assert.equal((await send(dispute(12106, invoiceTwo, paymentTwo))).status, 200);
      assert.equal(await count(), 10);

      const retry = refund(randomUUID(), "1");
      await pool.query(`CREATE FUNCTION public.pay03_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $fn$
        BEGIN RAISE EXCEPTION 'fixture persistence failure'; END; $fn$;
        CREATE TRIGGER pay03_fixture_fail BEFORE INSERT ON public.payment_financial_events
        FOR EACH ROW EXECUTE FUNCTION public.pay03_fixture_fail()`);
      try {
        assert.equal((await send(retry)).status, 503);
        assert.equal(await count(), 10);
      } finally {
        await pool.query("DROP TRIGGER pay03_fixture_fail ON public.payment_financial_events; DROP FUNCTION public.pay03_fixture_fail()");
      }
      const firstOrigin = await startChild();
      await assert.rejects(send(retry, { origin: firstOrigin, drop: true }));
      assert.equal(await count(), 11);
      await stopChild();
      const restartedOrigin = await startChild();
      for (const event of [retry, partial, pending]) assert.equal((await send(event, { origin: restartedOrigin })).status, 200);
      assert.equal(await count(), 11);
      await stopChild();

      for (const invalid of [undefined, "wrong", process.env.ADMIN_TOKEN, customerToken]) {
        const denied = await reconcile(invalid);
        assert.equal(denied.status, 401);
        assert.equal(denied.headers.get("cache-control"), "no-store");
      }
      const loginResult = await login();
      assert.equal(loginResult.status, 200);
      const { reconciliationToken } = await loginResult.json() as { reconciliationToken: string };
      const realNow = Date.now;
      try {
        const issued = Date.now();
        Date.now = () => issued + 16 * 60_000;
        assert.equal((await reconcile(reconciliationToken)).status, 401);
      } finally {
        Date.now = realNow;
      }
      assert.equal((await reconcile(reconciliationToken, "?eventLimit=101")).status, 400);
      assert.equal((await reconcile(reconciliationToken, "?eventCursor=bad")).status, 400);
      await pool.query("UPDATE public.payment_financial_events SET received_at = '2026-01-01T12:00:00.123456Z'");
      type AuditEvent = { order_id: string | null; provider_id: string; provider_status: string; reported_base_fils: number | null };
      const pages = async (filter = "") => {
        const seen: AuditEvent[] = [];
        let cursor: string | null = null;
        for (let index = 0; index < 8; index++) {
          const response = await reconcile(reconciliationToken, "?eventLimit=2" + filter + (cursor ? "&eventCursor=" + encodeURIComponent(cursor) : ""));
          assert.equal(response.status, 200);
          const raw = await response.text();
          assert.ok(!raw.includes(privateMarker));
          const result = JSON.parse(raw) as { financialEvents: AuditEvent[]; nextEventCursor: string | null };
          assert.ok(result.financialEvents.length <= 2);
          seen.push(...result.financialEvents);
          cursor = result.nextEventCursor;
          if (!cursor) return seen;
        }
        assert.fail("financial pages did not terminate");
      };
      const all = await pages();
      assert.equal(all.length, 11);
      assert.equal(new Set(all.map(event => event.provider_id + ":" + event.provider_status)).size, 11);
      assert.equal(all.filter(event => event.order_id === null).length, 4);
      assert.ok(all.some(event => event.reported_base_fils === 500));
      assert.ok(all.some(event => event.reported_base_fils === 2000));
      const firstAccount = await pages("&orderId=" + orderId);
      assert.equal(firstAccount.length, 6);
      assert.ok(firstAccount.every(event => event.order_id === orderId));
      assert.deepEqual((await pages("&orderId=" + second.id)).map(event => event.provider_id), ["12106"]);
      assert.ok(!(await pool.query("SELECT to_jsonb(f)::text FROM public.payment_financial_events f")).rows.some(row => row.to_jsonb.includes(privateMarker)));
      assert.ok(!fixture.logs.join("").includes(privateMarker));
      assert.ok(!fixture.logs.join("").includes(reconciliationToken));
      assert.deepEqual(await state(), originalState);
      assert.equal((await paymentStore.getByIdForHost(orderId, one))?.status, "paid");
      assert.equal(providerCalls, 2);
    } finally {
      await stopChild();
      globalThis.fetch = originalFetch;
      await fixture.close();
    }
  });
}
