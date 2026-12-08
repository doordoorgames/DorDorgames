import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import test from "node:test";
import express from "express";
import pino from "pino";

const fakeProvider = "https://provider.example.invalid";
const secretMarker = "provider-private-fixture-marker";
const nativeFetch = globalThis.fetch;

function configure(provider: string) {
  const url = new URL(process.env.PHASE1_TEST_DATABASE_URL ?? "postgresql://localhost/unconfigured");
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  assert.equal(url.pathname, "/dordor_phase1_test_pay02");
  Object.assign(process.env, {
    DATABASE_URL: url.href, MYFATOORAH_API_TOKEN: secretMarker, MYFATOORAH_API_BASE_URL: fakeProvider,
    MYFATOORAH_WEBHOOK_SECRET: "fixture-webhook-secret", ADMIN_TOKEN: "fixture-admin-token",
    ADMIN_USERNAME: "fixture-admin", ADMIN_PASSWORD: "fixture-admin-password",
    SESSION_SECRET: "fixture-reconciliation-session-key-at-least-32",
    PAYMENT_APP_URL: "https://app.example.invalid", PAYMENT_API_URL: "https://api.example.invalid",
  });
  delete process.env.MYFATOORAH_INVOICE_RECOVERY;
  globalThis.fetch = (input, init) => String(input).startsWith(fakeProvider + "/")
    ? nativeFetch(provider + String(input).slice(fakeProvider.length), init)
    : nativeFetch(input, init);
}

if (process.env.PAY02_FIXTURE_WORKER === "1") {
  configure(process.env.PAY02_FIXTURE_PROVIDER!);
  void import("./payment-recovery.js").then(async ({ recoverPendingPayment, startPaymentRecovery }) => {
    if (process.env.PAY02_FIXTURE_API === "1") {
      process.env.MYFATOORAH_INVOICE_RECOVERY = "true";
      const { default: checkout } = await import("../routes/checkout.js");
      const api = express();
      api.use(express.json());
      api.use("/api", checkout);
      const server = api.listen(0, "127.0.0.1");
      await once(server, "listening");
      const stop = startPaymentRecovery();
      server.on("close", () => { void stop(); });
      process.send?.("api-ready");
      return;
    }
    await recoverPendingPayment();
    process.send?.("done", () => process.exit(0));
  }).catch(error => { console.error(error); process.exit(1); });
} else {
  test("PAY-02 recovery against isolated PostgreSQL and a controlled MyFatoorah REST fixture", { timeout: 65000 }, async () => {
    type Scenario = { invoice: string; payment: string; mode: string; v2: number; v3: number };
    const byInvoice = new Map<string, Scenario>();
    const byPayment = new Map<string, Scenario>();
    const inFlight = new Set<string>();
    let peak = 0;
    let release = () => {};
    let hold = Promise.resolve();
    let observedTimeout = false;
    const provider = createServer(async (req, res) => {
      const isInquiry = req.url === "/v2/GetPaymentStatus";
      let body = "";
      for await (const chunk of req) body += chunk;
      const match = isInquiry ? byInvoice.get(JSON.parse(body).Key) : byPayment.get(decodeURIComponent(req.url!.split("/").at(-1)!));
      if (req.headers.authorization !== "Bearer " + secretMarker || !match) {
        res.statusCode = 404;
        return res.end();
      }
      if (isInquiry) match.v2++; else match.v3++;
      const flight = randomUUID();
      inFlight.add(flight);
      peak = Math.max(peak, inFlight.size);
      res.on("close", () => inFlight.delete(flight));
      if (match.mode === "hold" && isInquiry) await hold;
      if (match.mode === "timeout") {
        res.on("close", () => { observedTimeout = true; });
        return;
      }
      if (match.mode === "outage") {
        res.statusCode = 503;
        return res.end(JSON.stringify({ Message: secretMarker }));
      }
      if (match.mode === "malformed") return res.end("{broken");
      const data = isInquiry ? {
        InvoiceId: match.mode === "wrong-inquiry-invoice" ? "wrong" : match.invoice,
        InvoiceStatus: match.mode === "pending" ? "Pending" : "Paid",
        InvoiceTransactions: [{ TransactionStatus: "Success", PaymentId: match.payment }],
      } : {
        Invoice: { Id: match.mode === "wrong-details-invoice" ? "wrong" : match.invoice, Status: "PAID" },
        Transaction: { Status: "SUCCESS", PaymentId: match.mode === "wrong-payment" ? "another-transaction" : match.payment },
        Amount: { BaseCurrency: match.mode === "wrong-currency" ? "USD" : "KWD", ValueInBaseCurrency: match.mode === "wrong-amount" ? "2" : "1" },
      };
      return res.end(JSON.stringify({ IsSuccess: true, Data: data }));
    });
    const listen = async (server: Server) => {
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      return "http://127.0.0.1:" + address.port;
    };
    provider.listen(0, "127.0.0.1");
    const providerOrigin = await listen(provider);
    configure(providerOrigin);
    const { pool, ensureDatabaseSchema } = await import("@workspace/db");
    const { paymentStore } = await import("./payment-store.js");
    const { recoverPendingPayment, startPaymentRecovery } = await import("./payment-recovery.js");
    const { default: checkout } = await import("../routes/checkout.js");
    const { default: admin } = await import("../routes/admin.js");
    const { logger } = await import("./logger.js");
    const logs: string[] = [];
    const requestLogger = pino({}, { write: (line: string) => { logs.push(line); } });
    const api = express();
    api.use(express.json(), (req, _res, next) => {
      req.log = requestLogger;
      next();
    });
    api.use("/api", checkout, admin);
    const server = api.listen(0, "127.0.0.1");
    const origin = await listen(server);
    const host = randomUUID();
    const permanent = randomUUID();
    const balance = async (account = host) =>
      (await pool.query("SELECT remaining_minutes FROM public.hosts WHERE id = $1", [account])).rows[0].remaining_minutes;
    const row = async (id: string) => (await pool.query(`SELECT status, reconciliation_attempts AS attempts,
      reconcile_after AS due, reconciliation_last_result AS result, reconcile_lease_until AS lease,
      reconcile_lease_token AS token FROM public.payments WHERE id = $1`, [id])).rows[0];
    const due = (id: string) => pool.query("UPDATE public.payments SET reconcile_after = NOW() - interval '1 second' WHERE id = $1", [id]);
    const order = async (mode = "paid", opts: { linked?: boolean; account?: string } = {}) => {
      const scenario: Scenario = { invoice: randomUUID(), payment: randomUUID(), mode, v2: 0, v3: 0 };
      byInvoice.set(scenario.invoice, scenario);
      byPayment.set(scenario.payment, scenario);
      const saved = await paymentStore.beginCheckout({ hostId: opts.account ?? host, packageId: randomUUID(), amountFils: 1000, minutes: 30 });
      if (opts.linked !== false) await paymentStore.attachInvoice(saved.id, scenario.invoice, "https://fixture.example.invalid");
      return { id: saved.id, scenario };
    };
    const webhook = (s: Scenario) => {
      const fields = "Invoice.Id=" + s.invoice + ",Invoice.Status=PAID,Transaction.Status=SUCCESS,Transaction.PaymentId=" + s.payment + ",Invoice.ExternalIdentifier=";
      return nativeFetch(origin + "/api/checkout/webhook", {
        method: "POST", headers: { "Content-Type": "application/json",
          "myfatoorah-signature": createHmac("sha256", process.env.MYFATOORAH_WEBHOOK_SECRET!).update(fields).digest("base64") },
        body: JSON.stringify({ Event: { Code: 1, Name: "PAYMENT_STATUS_CHANGED" }, Data: {
          Invoice: { Id: s.invoice, Status: "PAID" }, Transaction: { Status: "SUCCESS", PaymentId: s.payment },
        } }),
      });
    };
    const callback = (s: Scenario) => nativeFetch(origin + "/api/checkout/callback?paymentId=" + s.payment, { redirect: "manual" });
    const recover = async (id: string) => { await due(id); await recoverPendingPayment(); };
    const spawnWorker = (api = false) => {
      const child = spawn(process.execPath, [process.argv[1]], { env: {
        ...process.env, PAY02_FIXTURE_WORKER: "1", PAY02_FIXTURE_PROVIDER: providerOrigin,
        PAY02_FIXTURE_API: api ? "1" : "0",
      }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
      child.stdout?.on("data", chunk => logs.push(String(chunk)));
      child.stderr?.on("data", chunk => logs.push(String(chunk)));
      return child;
    };
    const waitUntil = async (ready: () => boolean) => {
      for (let retry = 0; retry < 600 && !ready(); retry++) await new Promise(resolve => setTimeout(resolve, 20));
      assert.ok(ready(), "fixture request did not arrive");
    };
    const children = new Set<ReturnType<typeof spawnWorker>>();
    const originalWarn = logger.warn;
    logger.warn = requestLogger.warn.bind(requestLogger);

    try {
      await ensureDatabaseSchema();
      // Freeze older fixture rows so each worker sees only the orders under test.
      await pool.query("UPDATE public.payments SET reconcile_after = NOW() + interval '1 day', reconcile_lease_until = NULL, reconcile_lease_token = NULL");
      for (const [id, isPermanent] of [[host, false], [permanent, true]] as const) {
        await pool.query(`INSERT INTO public.hosts(id,full_name,email,phone,password_hash,remaining_minutes,permanent_test_access)
          VALUES ($1,'Fixture',$2,$3,'fixture',0,$4)`, [id, id + "@example.invalid", id, isPermanent]);
      }
      await (startPaymentRecovery())();
      for (const signal of ["callback", "webhook", "neither", "concurrent"] as const) {
        const item = await order();
        const before = await balance();
        await due(item.id);
        const operations: Promise<unknown>[] = [recoverPendingPayment()];
        if (signal === "callback" || signal === "concurrent") operations.push(callback(item.scenario).then(r => assert.equal(r.status, 303)));
        if (signal === "webhook" || signal === "concurrent") operations.push(webhook(item.scenario).then(r => assert.equal(r.status, 200)));
        await Promise.all(operations);
        assert.equal((await row(item.id)).status, "paid");
        assert.equal(await balance(), before + 30);
        assert.equal((await webhook(item.scenario)).status, 200);
        assert.equal((await callback(item.scenario)).status, 303);
        assert.equal(await balance(), before + 30);
      }

      const delayed = await order("pending");
      await recover(delayed.id);
      assert.equal((await row(delayed.id)).result, "awaiting_payment");
      await pool.query("UPDATE public.payments SET checkout_expires_at = NOW() - interval '2 days' WHERE id = $1", [delayed.id]);
      delayed.scenario.mode = "paid";
      await recover(delayed.id);
      assert.equal((await row(delayed.id)).status, "paid");
      for (const status of ["failed", "cancelled"] as const) {
        const item = await order();
        await paymentStore.markGatewayStatus(item.id, status);
        await recover(item.id);
        assert.equal((await row(item.id)).status, "paid");
      }

      for (const mode of ["outage", "malformed", "wrong-inquiry-invoice", "wrong-details-invoice", "wrong-payment", "wrong-currency", "wrong-amount", "timeout"]) {
        const item = await order(mode);
        const before = await balance();
        await recover(item.id);
        const failed = await row(item.id);
        assert.equal(failed.status, "pending", mode);
        assert.equal(failed.result, "deferred", mode);
        assert.equal(failed.lease, null, mode);
        assert.equal(await balance(), before, mode);
        if (mode === "outage") {
          assert.equal((await webhook(item.scenario)).status, 503);
          assert.equal((await callback(item.scenario)).status, 303);
          const calls = item.scenario.v2;
          await recoverPendingPayment();
          assert.equal(item.scenario.v2, calls);
          assert.ok(failed.due.getTime() - Date.now() > 80_000);
          await recover(item.id);
          const second = await row(item.id);
          assert.equal(second.attempts, 2);
          assert.ok(second.due.getTime() - Date.now() > 175_000 && second.due.getTime() - Date.now() < 215_000);
          await pool.query("UPDATE public.payments SET reconciliation_attempts = 12 WHERE id = $1", [item.id]);
          await recover(item.id);
          const capped = await row(item.id);
          assert.equal(capped.attempts, 12);
          assert.ok(capped.due.getTime() - Date.now() > 21_590_000 && capped.due.getTime() - Date.now() < 21_635_000);
        }
        item.scenario.mode = "paid";
        await recover(item.id);
        assert.equal(await balance(), before + 30, mode);
      }
      assert.ok(observedTimeout);
      assert.ok(!JSON.stringify(logs).includes(secretMarker));

      const original = await order();
      const forged = await order();
      await recover(original.id);
      const before = await balance();
      // A verification that claims a transaction already credited to a different
      // invoice still cannot bypass the unique provider transaction constraint.
      forged.scenario.payment = original.scenario.payment;
      byPayment.set(forged.scenario.payment, forged.scenario);
      await recover(forged.id);
      assert.equal(await balance(), before);
      assert.equal((await row(forged.id)).result, "deferred");

      const broken = await order();
      await pool.query(`
        CREATE FUNCTION public.pay02_fixture_fail() RETURNS trigger LANGUAGE plpgsql AS $fn$
        BEGIN RAISE EXCEPTION 'fixture credit transaction failed'; END;
        $fn$;
        CREATE TRIGGER pay02_fixture_fail BEFORE UPDATE ON public.payments
        FOR EACH ROW WHEN (NEW.status = 'paid') EXECUTE FUNCTION public.pay02_fixture_fail()
      `);
      try {
        await recover(broken.id);
        assert.equal(await balance(), before);
        assert.equal((await row(broken.id)).status, "pending");
      } finally {
        await pool.query("DROP TRIGGER pay02_fixture_fail ON public.payments; DROP FUNCTION public.pay02_fixture_fail()");
      }
      await recover(broken.id);
      assert.equal(await balance(), before + 30);
      // A committed credit followed by a lost result is recovered by replay.
      const originalFulfill = paymentStore.fulfill;
      const lost = await order();
      paymentStore.fulfill = async (...args) => { await originalFulfill(...args); throw new Error(secretMarker); };
      try { await recover(lost.id); } finally { paymentStore.fulfill = originalFulfill; }
      assert.equal((await row(lost.id)).status, "paid");
      await recover(lost.id);
      assert.equal(await balance(), before + 60);

      const unlinked = await order("paid", { linked: false });
      await pool.query("UPDATE public.payments SET created_at = NOW() - interval '2 hours' WHERE id = $1", [unlinked.id]);
      await recover(unlinked.id);
      assert.equal(unlinked.scenario.v2, 0);
      assert.equal((await webhook(unlinked.scenario)).status, 503);
      assert.equal((await callback(unlinked.scenario)).status, 303);
      assert.equal((await row(unlinked.id)).status, "pending");
      const login = await nativeFetch(origin + "/api/admin/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: process.env.ADMIN_USERNAME, password: process.env.ADMIN_PASSWORD }),
      });
      assert.equal(login.status, 200);
      const { reconciliationToken } = await login.json() as { reconciliationToken: string };
      const auth = { headers: { Authorization: "Bearer " + reconciliationToken } };
      const report = await nativeFetch(origin + "/api/admin/payment-reconciliation", auth);
      assert.equal(report.status, 200);
      const listed = (await report.json() as { orders: { id: string; requires_operator: boolean; reconciliation_last_result: string }[] }).orders;
      assert.ok(listed.some(item => item.id === unlinked.id && item.requires_operator));
      assert.ok(listed.some(item => item.id === forged.id && item.reconciliation_last_result === "deferred"));
      const lookup = await nativeFetch(origin + "/api/admin/payment-reconciliation?orderId=" + unlinked.id, auth);
      assert.equal(lookup.status, 200);
      assert.deepEqual((await lookup.json() as { orders: { id: string }[] }).orders.map(item => item.id), [unlinked.id]);

      const test99 = await order("paid", { account: permanent });
      await recover(test99.id);
      assert.equal(await balance(permanent), 30);
      assert.equal((await pool.query("SELECT permanent_test_access FROM public.hosts WHERE id = $1", [permanent])).rows[0].permanent_test_access, true);

      const killed = await order("hold");
      hold = new Promise(resolve => { release = resolve; });
      await due(killed.id);
      const child = spawnWorker(true);
      children.add(child);
      const [ready] = await once(child, "message", { signal: AbortSignal.timeout(15000) });
      assert.equal(ready, "api-ready");
      await waitUntil(() => killed.scenario.v2 === 1);
      const claimed = await row(killed.id);
      assert.ok(claimed.lease && claimed.token && claimed.due > claimed.lease);
      const exited = once(child, "exit");
      child.kill();
      await exited;
      children.delete(child);
      release();
      assert.deepEqual(await row(killed.id), claimed);
      await due(killed.id);
      await recoverPendingPayment();
      assert.equal(killed.scenario.v2, 1);
      await pool.query("UPDATE public.payments SET reconcile_lease_until = NOW() - interval '1 second' WHERE id = $1", [killed.id]);
      killed.scenario.mode = "paid";
      const replacement = spawnWorker(true);
      children.add(replacement);
      const [message] = await once(replacement, "message", { signal: AbortSignal.timeout(15000) });
      assert.equal(message, "api-ready");
      await waitUntil(() => killed.scenario.v3 > 0);
      for (let retry = 0; retry < 250 && (await row(killed.id)).status !== "paid"; retry++) {
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.equal((await row(killed.id)).status, "paid");
      const replacementExited = once(replacement, "exit");
      replacement.kill();
      await replacementExited;
      children.delete(replacement);

      const batch = await Promise.all(Array.from({ length: 5 }, () => order("hold")));
      hold = new Promise(resolve => { release = resolve; });
      peak = 0;
      for (const item of batch) await due(item.id);
      const counts = () => batch.reduce((n, item) => n + item.scenario.v2, 0);
      const separateProcesses = Array.from({ length: 3 }, () => spawnWorker());
      const workers = separateProcesses.map(worker => {
        children.add(worker);
        return once(worker, "exit").then(([code]) => {
          children.delete(worker);
          assert.equal(code, 0);
        });
      });
      workers.push(...Array.from({ length: 5 }, () => recoverPendingPayment()));
      await waitUntil(() => counts() === 2);
      assert.equal(peak, 2);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM public.payments WHERE reconcile_lease_until > NOW()")).rows[0].n, 2);
      release();
      await Promise.all(workers);
      for (const item of batch) item.scenario.mode = "paid";
      for (let index = 0; index < batch.length; index++) await recoverPendingPayment();
      for (const item of batch) assert.equal((await row(item.id)).status, "paid");
      assert.ok(peak <= 2);
      assert.ok(!logs.join("").includes(secretMarker));
    } finally {
      logger.warn = originalWarn;
      for (const child of children) child.kill();
      release();
      globalThis.fetch = nativeFetch;
      for (const listener of [provider, server]) { listener.closeAllConnections(); listener.close(); }
      await pool.end();
    }
  });
}
