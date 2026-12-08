import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import test from "node:test";
import express from "express";
import pino from "pino";

test("OPS-02 bounds callback, webhook and provider resources on isolated PostgreSQL", { timeout: 60000 }, async () => {
  const database = new URL(process.env.PHASE1_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(database.hostname));
  assert.equal(database.pathname, "/dordor_phase1_test_ops02");
  const upstream = "https://provider.example.invalid";
  const secret = "fixture-private-payment-body";
  Object.assign(process.env, {
    DATABASE_URL: database.href, DB_POOL_MAX: "4",
    MYFATOORAH_API_BASE_URL: upstream, MYFATOORAH_API_TOKEN: secret,
    MYFATOORAH_WEBHOOK_SECRET: "fixture-webhook-secret",
    PAYMENT_APP_URL: "https://app.example.invalid", PAYMENT_API_URL: "https://api.example.invalid",
  });
  delete process.env.PAYMENT_CALLBACK_TRUSTED_PROXY_IPS;

  const { pool, ensureDatabaseSchema } = await import("@workspace/db");
  const { paymentStore } = await import("./payment-store.js");
  const { recoverPendingPayment } = await import("./payment-recovery.js");
  const { admitPaymentCallback, paymentCallbackPeer, paymentWebhookBody, processPaymentNotice } = await import("./payment-notices.js");
  const { default: checkout } = await import("../routes/checkout.js");
  const nativeFetch = globalThis.fetch;
  const originalNow = Date.now;
  const originalLookup = paymentStore.getByInvoiceId;
  const originalFulfill = paymentStore.fulfill;
  let time = Date.now();
  Date.now = () => time;
  const nextWindow = () => { time += 60_001; };
  type Item = { invoice: string; payment: string; mode: string; calls: number; aborted: boolean; id?: string };
  const byInvoice = new Map<string, Item>();
  const byPayment = new Map<string, Item>();
  let upstreamCalls = 0;
  let activeUpstream = 0;
  let peakUpstream = 0;
  let release = () => {};
  let barrier = Promise.resolve();
  let dbLookups = 0;
  let fulfillCalls = 0;
  const logs: string[] = [];
  const log = pino({}, { write: line => { logs.push(line); } });
  const listen = async (server: Server) => {
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return "http://127.0.0.1:" + address.port;
  };
  const provider = createServer(async (req, res) => {
    upstreamCalls++;
    activeUpstream++;
    peakUpstream = Math.max(peakUpstream, activeUpstream);
    res.on("close", () => { activeUpstream--; });
    const inquiry = req.url === "/v2/GetPaymentStatus";
    let body = "";
    for await (const part of req) body += part;
    const item = inquiry ? byInvoice.get(JSON.parse(body).Key) : byPayment.get(req.url!.split("/").at(-1)!);
    if (!item) {
      res.statusCode = 404;
      return res.end(JSON.stringify({ Message: secret }));
    }
    item.calls++;
    if (item.mode === "hold") await barrier;
    if (item.mode === "timeout") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write('{"IsSuccess":');
      res.on("close", () => { item.aborted = true; });
      return;
    }
    if (item.mode === "oversized") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write(" ".repeat(300 * 1024));
      res.on("close", () => { item.aborted = true; });
      return;
    }
    if (item.mode === "outage") {
      res.statusCode = 503;
      return res.end(JSON.stringify({ Message: secret }));
    }
    const data = inquiry ? {
      InvoiceId: item.invoice, InvoiceStatus: "Paid",
      InvoiceTransactions: [{ TransactionStatus: "Success", PaymentId: item.payment }],
    } : {
      Invoice: { Id: item.invoice, Status: "PAID" },
      Transaction: { PaymentId: item.payment, Status: "SUCCESS" },
      Amount: { BaseCurrency: "KWD", ValueInBaseCurrency: "1" },
    };
    return res.end(JSON.stringify({ IsSuccess: true, Data: data }));
  });
  provider.listen(0, "127.0.0.1");
  const providerOrigin = await listen(provider);
  globalThis.fetch = (input, options) => String(input).startsWith(upstream + "/")
    ? nativeFetch(providerOrigin + String(input).slice(upstream.length), options)
    : nativeFetch(input, options);

  const api = express();
  api.set("trust proxy", 1);
  api.use((req, _res, next) => { req.log = log; next(); });
  api.post("/api/checkout/webhook", paymentWebhookBody);
  api.use("/api", checkout);
  const server = api.listen(0, "127.0.0.1");
  const origin = await listen(server);
  const host = randomUUID();
  const add = async (mode = "paid", linked = true): Promise<Item> => {
    const item: Item = { invoice: randomUUID(), payment: randomUUID(), mode, calls: 0, aborted: false };
    byInvoice.set(item.invoice, item);
    byPayment.set(item.payment, item);
    if (linked) {
      const order = await paymentStore.beginCheckout({ hostId: host, packageId: randomUUID(), amountFils: 1000, minutes: 30 });
      item.id = order.id;
      await paymentStore.attachInvoice(order.id, item.invoice, "https://fixture.example.invalid");
    }
    return item;
  };
  const balance = async () => (await pool.query("SELECT remaining_minutes FROM public.hosts WHERE id = $1", [host])).rows[0].remaining_minutes;
  const callback = (paymentId: string, index = 0) => nativeFetch(
    origin + "/api/checkout/callback" + paymentId, {
      redirect: "manual", headers: { "X-Forwarded-For": "192.0.2." + (1 + index % 200), "X-Real-IP": "198.51.100." + (1 + index % 200) },
    },
  );
  const signedBody = (item: Item) => JSON.stringify({
    Event: { Code: 1, Name: "PAYMENT_STATUS_CHANGED" },
    Data: { Invoice: { Id: item.invoice, Status: "PAID" }, Transaction: { Status: "SUCCESS", PaymentId: item.payment } },
  });
  const signature = (item: Item) => createHmac("sha256", process.env.MYFATOORAH_WEBHOOK_SECRET!)
    .update("Invoice.Id=" + item.invoice + ",Invoice.Status=PAID,Transaction.Status=SUCCESS,Transaction.PaymentId=" + item.payment + ",Invoice.ExternalIdentifier=")
    .digest("base64");
  const webhook = (body: string, sign: string) => nativeFetch(origin + "/api/checkout/webhook", {
    method: "POST", headers: { "Content-Type": "application/json", "myfatoorah-signature": sign }, body,
  });
  const signed = (item: Item) => webhook(signedBody(item), signature(item));
  const waitUntil = async (condition: () => boolean) => {
    for (let i = 0; i < 250 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(condition(), "fixture condition was not met");
  };
  let maxPoolWaiters = 0;
  let maxPoolBusy = 0;
  let samplePool = false;
  const poolSample = setInterval(() => {
    if (!samplePool) return;
    maxPoolWaiters = Math.max(maxPoolWaiters, pool.waitingCount);
    maxPoolBusy = Math.max(maxPoolBusy, pool.totalCount - pool.idleCount);
  }, 5);
  paymentStore.getByInvoiceId = async (...args) => { dbLookups++; return originalLookup(...args); };
  paymentStore.fulfill = async (...args) => { fulfillCalls++; return originalFulfill(...args); };

  try {
    await ensureDatabaseSchema();
    await pool.query("UPDATE public.payments SET reconcile_after = NOW() + interval '1 day'");
    await pool.query("INSERT INTO public.hosts(id,full_name,email,phone,password_hash,remaining_minutes) VALUES ($1,'Fixture',$2,$3,'fixture',0)",
      [host, host + "@example.invalid", host]);
    const unknown = await add("paid", false);
    for (const suffix of ["", "?paymentId=", "?paymentId=bad%20value", "?paymentId=" + "a".repeat(129), "?paymentId=one&paymentId=two"]) {
      const response = await callback(suffix);
      assert.equal(response.status, 303);
      assert.equal(response.headers.get("location"), "https://app.example.invalid/payment-result");
      await response.text();
    }
    const invalid = [
      await webhook(signedBody(unknown), "bad"),
      await webhook('{"broken":' + secret, "bad"),
      await webhook(JSON.stringify({ bad: secret.repeat(1024) }), "bad"),
      await webhook(JSON.stringify({ somethingElse: true }), "bad"),
    ];
    assert.deepEqual(invalid.map(r => r.status), [401, 400, 413, 400]);
    for (const response of invalid) assert.ok(!(await response.text()).includes(secret));
    assert.equal(upstreamCalls, 0);
    assert.equal(dbLookups, 0);
    assert.equal((await signed(unknown)).status, 503);
    assert.equal(dbLookups, 1);
    assert.equal(upstreamCalls, 0);
    const unknownResult = await callback("?paymentId=" + unknown.payment);
    assert.equal(unknownResult.headers.get("location"), "https://app.example.invalid/payment-result");
    assert.equal(await balance(), 0);

    nextWindow();
    for (let index = 0; index < 26; index++) {
      const response = await callback("?paymentId=" + unknown.payment, index);
      assert.equal(response.status, 303);
      await response.text();
    }
    assert.equal(unknown.calls, 21, "untrusted forwarded headers share one callback budget");
    assert.equal(paymentCallbackPeer({ socket: { remoteAddress: "::ffff:127.0.0.1" } as never, get: (() => "198.51.100.10") as never }), "127.0.0.1");
    process.env.PAYMENT_CALLBACK_TRUSTED_PROXY_IPS = "127.0.0.1";
    assert.equal(paymentCallbackPeer({ socket: { remoteAddress: "::ffff:127.0.0.1" } as never, get: (() => "198.51.100.10") as never }), "198.51.100.10");
    delete process.env.PAYMENT_CALLBACK_TRUSTED_PROXY_IPS;
    nextWindow();
    await callback("?paymentId=" + unknown.payment);
    assert.equal(unknown.calls, 22);

    nextWindow();
    const [first, second, blocked, signedOne, signedTwo, signedBusy, recovered] =
      await Promise.all(Array.from({ length: 7 }, () => add("hold")));
    const warmConnections = await Promise.all(Array.from({ length: 4 }, () => pool.connect()));
    for (const connection of warmConnections) connection.release();
    samplePool = true;
    barrier = new Promise(resolve => { release = resolve; });
    const starts = dbLookups;
    const startCredits = fulfillCalls;
    const duplicates = Array.from({ length: 12 }, (_, i) => callback("?paymentId=" + first.payment, i));
    const unrelated = callback("?paymentId=" + second.payment);
    await waitUntil(() => first.calls + second.calls === 2);
    assert.equal((await callback("?paymentId=" + blocked.payment)).status, 303);
    assert.equal(blocked.calls, 0);
    const webhookOne = signed(signedOne);
    const webhookTwo = signed(signedTwo);
    await waitUntil(() => signedOne.calls + signedTwo.calls === 2);
    assert.equal((await signed(signedBusy)).status, 503);
    assert.equal(signedBusy.calls, 0);
    await pool.query("UPDATE public.payments SET reconcile_after = NOW() WHERE id = $1", [recovered.id]);
    const worker = recoverPendingPayment();
    await waitUntil(() => recovered.calls === 1);
    assert.equal(peakUpstream, 5);
    assert.equal(pool.totalCount - pool.idleCount, 0, "upstream waits hold no pool connections");
    release();
    const completed = await Promise.all([...duplicates, unrelated, webhookOne, webhookTwo]);
    await worker;
    samplePool = false;
    assert.equal(completed.filter(r => r.status === 303).length, 13);
    assert.equal(completed.filter(r => r.status === 200).length, 2);
    assert.equal(first.calls, 1);
    assert.equal(dbLookups - starts, 5);
    assert.equal(fulfillCalls - startCredits, 5);
    assert.equal(await balance(), 150);
    assert.equal((await signed(signedOne)).status, 200);
    await callback("?paymentId=" + first.payment);
    assert.equal(await balance(), 150);

    nextWindow();
    for (const mode of ["outage", "oversized", "timeout"]) {
      const item = await add(mode);
      const started = performance.now();
      const response = await callback("?paymentId=" + item.payment);
      assert.equal(response.status, 303);
      assert.ok(!(await response.text()).includes(secret));
      assert.equal(await balance(), 150 + ["outage", "oversized", "timeout"].indexOf(mode) * 30);
      if (mode !== "outage") await waitUntil(() => item.aborted);
      if (mode === "timeout") assert.ok(performance.now() - started >= 7500 && performance.now() - started < 12000);
      item.mode = "paid";
      const retry = await callback("?paymentId=" + item.payment);
      assert.ok(retry.headers.get("location")?.includes(item.id!));
      assert.equal(item.calls, 2);
    }

    const locked = await add();
    const lock = await pool.connect();
    let lockedResponse: Response;
    try {
      await lock.query("BEGIN");
      await lock.query("SELECT id FROM public.payments WHERE id = $1 FOR UPDATE", [locked.id]);
      const started = performance.now();
      lockedResponse = await signed(locked);
      assert.equal(lockedResponse.status, 503);
      assert.ok(performance.now() - started < 6000);
    } finally {
      await lock.query("ROLLBACK");
      lock.release();
    }
    assert.equal(await balance(), 240);
    assert.equal((await signed(locked)).status, 200);
    assert.equal(await balance(), 270);
    assert.ok(!logs.join("").includes(secret));

    nextWindow();
    const heapBefore = process.memoryUsage().heapUsed;
    let admitted = 0;
    for (let i = 0; i < 5000; i++) if (admitPaymentCallback("fixture-" + i)) admitted++;
    assert.equal(admitted, 120);
    nextWindow();
    assert.equal(admitPaymentCallback("fixture-4999"), true);
    let unlock = () => {};
    const pending = new Promise<void>(resolve => { unlock = resolve; });
    const work = Array.from({ length: 24 }, (_, i) => processPaymentNotice("same", true, () => pending)
      .then(() => i).catch(() => -1));
    unlock();
    assert.equal((await Promise.all(work)).filter(i => i >= 0).length, 16);
    assert.equal(await processPaymentNotice("same", true, async () => "reused"), "reused");
    const heapAfter = process.memoryUsage().heapUsed;
    assert.ok(maxPoolWaiters <= 2, "saturation-phase pool waiters: " + maxPoolWaiters);
    console.log(JSON.stringify({ upstreamCalls, peakUpstream, maxPoolWaiters, maxPoolBusy, admitted, heapBefore, heapAfter }));
  } finally {
    release();
    clearInterval(poolSample);
    Date.now = originalNow;
    globalThis.fetch = nativeFetch;
    paymentStore.getByInvoiceId = originalLookup;
    paymentStore.fulfill = originalFulfill;
    for (const listener of [provider, server]) { listener.closeAllConnections(); listener.close(); }
    await pool.end();
  }
});
