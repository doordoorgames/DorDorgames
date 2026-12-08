# Dordor Phase 1 progress

Baseline and fetched origin/main: 7fd7111240ede6153c7c8700937f3d91b0ec8650.
Forehead main checked at 42fd37529b21053847ae01a532c9662e07c03ef1.
The original store.ts and routes/auth.ts changes survived. The worktree now uses local/phase1-remediation.

- PAY-01: recovered field-specific SQL and compare-and-swap password updates. The debit SQL excludes permanent accounts. Added an isolated PostgreSQL regression fixture.
- PAY-02: added an opt-in Railway worker with durable PostgreSQL scheduling, bounded backoff/concurrency, invoice lookup followed by V3 detail verification, and operator visibility. Capped browser polling and retained the order-status URL.
- OPS-02: callback parameter validation, per-process request limits, shared in-flight lookups, eight-second verification deadlines and reserved signed-webhook capacity. Signed payment webhooks resolve the local invoice before the provider lookup.
- PAY-03: signed refund/dispute audit records and an authorized read-only operator endpoint. These records do not debit purchased time. Replay uses a unique digest of signed fields. Portal reconciliation and policy approval remain open.
- OPS-03: integrated Word Games room and player inserts, entitlement debit and keyed request result now share one PostgreSQL transaction. The monorepo client sends a key. Standalone Forehead also sends the key in its local feature branch. Cross-service Tfadhloon/Spy creation remains open.

## Verification

- Existing bundled MyFatoorah and host-session unit tests: 5 passed.
- New bundled callback/signature tests: 2 passed.
- pnpm install fails to link workspace packages on this Windows executor (EPERM). Hoisted install obtained dependencies but also failed to link local packages. Using the hoisted dependency files and local copies of workspace sources under the ignored node_modules directory, API, Doordoor, and integrated Word Games type checks passed. API and Doordoor builds passed. Integrated Word Games built with synthetic Supabase config.
- PostgreSQL binaries downloaded for a loopback fixture. The first database test invocation failed with ECONNREFUSED before assertions because initdb stalled before instance startup. On the resumed run, the isolated PostgreSQL instance started successfully and the concurrency fixture passed.
- No pushes, deploys, real payment operations or production data access.

## Staging and rollback

Apply additive bootstrap DDL for the reconciliation scheduling columns and index, financial-event table, and Word Games room request table. Restrict access to database audit records. Test migration lock duration on staging before rollout. Keep MYFATOORAH_INVOICE_RECOVERY disabled until sandbox confirms V2 invoice inquiry and V3 payment details against the same merchant account. Confirm V2 signed payment, refund and dispute subscriptions, and delivery retries in the MyFatoorah dashboard. Existing Vercel public env is sufficient for the patched monorepo frontend; confirm the actual production frontend deployment mapping. Revert application code or disable the worker if required. Retain audit and scheduling data and the additive schema during rollback. Rolling back the room route reverts its debit safety fix.

Before accepting real payments, review old/unlinked invoices in MyFatoorah and match them manually to local orders. Operator access is via the existing admin control and GET /api/admin/payment-reconciliation. Confirm authorized operators can see stale orders, events and unmatched invoices. Compare refund and dispute records against the portal before taking any action. Approve merchant legal identity, support email and phone, refund eligibility and timeframe, treatment of unused and consumed minutes, chargebacks, and Arabic and English policy text.

Next: verify recovery across process restarts and room failure behavior, complete checkout browser and provider sandbox tests, validate the standalone Forehead client against the integrated API, and implement durable cross-service activation and compensation in Tfadhloon and Spy.

## Local checkpoints

- 214a694 Checkpoint payment reconciliation and transactional Word Games room setup
- b54512c Isolate Dordor account writes from hosting balances
- 51671e2 Reuse the room creation key when retrying hosting

## Changed files in DorDorgames

- artifacts/api-server/src/games/forehead/routes/rooms.ts
- artifacts/api-server/src/index.ts
- artifacts/api-server/src/lib/myfatoorah.ts
- artifacts/api-server/src/lib/payment-financial-events.ts
- artifacts/api-server/src/lib/payment-notices.ts
- artifacts/api-server/src/lib/payment-reconciliation.ts
- artifacts/api-server/src/lib/payment-recovery.ts
- artifacts/api-server/src/lib/phase1-notices.test.ts
- artifacts/api-server/src/lib/phase1-postgres.test.ts
- artifacts/api-server/src/lib/store.ts
- artifacts/api-server/src/routes/admin.ts
- artifacts/api-server/src/routes/auth.ts
- artifacts/api-server/src/routes/checkout.ts
- artifacts/doordoor/src/pages/public-site.tsx
- artifacts/forehead-guess/src/pages/home.tsx
- lib/db/src/index.ts

Forehead client checkpoint changes artifacts/forehead-guess/src/pages/home.tsx only.

## Before and after

Previously a browser return or webhook was required to look up payment, and an unrelated account write could overwrite credits. The local patch adds signed webhook routing, bounded independent invoice inquiry, authoritative transaction verification, existing atomic credit, and read-only visibility for pending orders and signed financial events. Failed and cancelled rows with attached invoices remain eligible for verification. Local browser polling limits do not stop server recovery. Orders without a saved invoice require operator comparison against the provider portal.

## Test commands

- pnpm typecheck:libs and pnpm --filter @workspace/api-server --filter @workspace/doordoor --filter @workspace/forehead-guess typecheck.
- pnpm --filter @workspace/api-server build and the matching Doordoor and Forehead builds. Word Games used synthetic public Supabase settings.
- node --test against locally bundled myfatoorah, host-access, and phase1-notices fixtures: 7 passed. Existing permanent-test-access and host-login-alias tests: 4 passed.
- node --test against the bundled phase1-postgres fixture: first run failed to connect, second run reached PostgreSQL but failed loading the bundled development logger, and the rerun with NODE_ENV=production passed (1 test, 0 failures). The fixture used real PostgreSQL and mocked MyFatoorah. Gateway sandbox, browser end-to-end and process restart across real DB sessions remain unverified.

## Readiness

Phase 1 is incomplete. Do not deploy these checkpoints as a commercial launch release. PAY-01 Fixed and Verified for the tested PostgreSQL write paths. PAY-02 Partially Fixed. OPS-02 Partially Fixed (mocked behavior verified). OPS-03 Partially Fixed (integrated Word Games only). PAY-03 Partially Fixed technically and Awaiting Client Decision for customer policy. Latest checked Tfadhloon f892038a44ce33edf744090e6897d704548068a4 and Spy 3d11915a713845014d7479ffd6cf0d8d990deb32 still depend on external room stores.


## Spy OPS-03 local verification

The existing activation, Firebase adapter, route and rules files survived the disconnect. Restored API mounting, additive PostgreSQL schema and the Spy browser retry flow, and created the missing regression fixture. An authenticated host owns each durable request. The room and host are written together with a Firebase conditional PUT before the PostgreSQL debit. A retry resumes the same request. Compensation conditionally tombstones only the matching activation and never restores minutes.

The isolated PostgreSQL suite passed with a controlled Firebase REST fixture. It exercised atomic room/host errors, response loss after a write, a real subprocess exit and recovery, transaction rollback, duplicate/concurrent requests, cross-account rejection, scoped compensation, no extra debits, permanent Test99 access and guest joining through the existing browser code with a Firebase double. API typecheck, API build and frontend syntax checks passed. Firebase Emulator and hosted Firebase verification are open.

Before any rollout, configure SPY_FIREBASE_DATABASE_URL, SPY_FIREBASE_CLIENT_EMAIL and SPY_FIREBASE_PRIVATE_KEY on the API server only. Validate the proposed Spy Firebase rules against the full active rules in the emulator, including ancestor grants, guest joins, and existing lobby operations. Coordinate the API, rules, and standalone Spy frontend rollout. Recovery requires an authenticated retry with the original request ID. No production data was touched.

## OPS-03 integrated Word Games and standalone Forehead

Verified locally on isolated PostgreSQL through the integrated HTTP room routes with real fixture host sessions. The first run exposed a raw Drizzle timestamp string passed to a Date-typed insert. The API now normalizes that value before insertion. Transaction structure and business rules are unchanged.

The bundled rooms.integration.test.ts suite passed (1 test, 0 failures). It verified successful room and host-player creation, rollback at the debit, room, player and idempotency result writes, same-key duplicates and concurrency, different-key concurrency, cross-account isolation, payload conflict, exhausted and expired accounts, renewal from a positive balance, permanent Test99 access and anonymous guest join. A separate API process committed a request, dropped the HTTP response, then exited. Replay through the other process returned the same room and host and did not debit again.

Both browser clients keep pending keys in per-tab session storage across reloads and send the key and cookies to the integrated API. Successful or definitively rejected attempts clear the pending key, and changed parameters get a new key. Standalone Forehead explicitly includes cross-origin credentials and sends the integrated API's supported mode for Dykm, preserving the existing client route and mode state. The two bundled room-request.test.ts transport fixtures passed (2 tests, 0 failures). They used a controlled fetch response, not a rendered browser.

API, integrated frontend and standalone frontend type checks and builds passed. Windows pnpm installation hit EPERM creating a workspace symlink. Standalone verification used copied local dependency files and packages from its own source. The integrated frontend build used synthetic public Supabase settings. No new schema change is required. Standalone checkpoint: 61fee0bcd2e4fd173a80eb3accdb698cce4f1bdc. No push, deploy, production data access or payment activity.

## PAY-02 local recovery verification

Fetched DorDorgames origin/main at 7fd7111. The Phase 1 branch already contained it. Local recovery is verified with controlled provider responses. MYFATOORAH_INVOICE_RECOVERY still requires an explicit true value and must stay disabled until authorized sandbox verification succeeds.

PostgreSQL serializes lease allocation across processes, caps recovery at two claimed orders across replicas, and persists the 45-second lease and the next retry before contacting the provider. Provider calls have individual eight-second deadlines and share a 20-second recovery budget. The schedule retains exponential delay from 90 seconds to six hours plus up to 30 seconds of jitter. Retries continue at the bounded cadence so a delayed successful payment is not abandoned. The protected reconciliation report shows persisted outcomes and supports lookup by local order ID. Provider error bodies and credentials are excluded from callback, webhook and checkout logs.

The isolated PostgreSQL test used the existing loopback cluster and a dedicated dordor_phase1_test_pay02 database. The final run of node --test ../dordor-phase1-test-output/pay02.test.cjs passed 1 test with 0 failures. It ran recovery alongside signed webhooks and callbacks, including delivery absence and duplicate delivery. It terminated a recovery-enabled API subprocess during a provider request, verified persisted scheduling and the unexpired lease, and restarted a second API subprocess to recover the expired lease. Parallel worker subprocesses and calls observed a peak of two recovery provider requests. It covered delayed settlement, paid confirmation of failed and cancelled orders, outage and an actual request timeout, malformed replies, amount/currency/invoice/payment-ID checks, a transaction already owned by another invoice, exponential and capped retry delays, rollback, lost credit result, exactly-once crediting, log redaction, Test99 and unlinked orders. The existing MyFatoorah unit suite passed 3 tests with 0 failures. API typecheck and build passed.

For missing invoice IDs, use the protected GET /api/admin/payment-reconciliation listing or its orderId lookup. These orders remain durable and flagged for operator review. The configured read APIs require a provider invoice or payment identifier, and the local checkout ID alone is not provider proof. Verify the match using independent gateway evidence through approved support or merchant operations. Keep ambiguous orders unresolved. Recovery never creates a checkout or credits an unlinked order.

The schema bootstrap adds lease expiry, lease token, last outcome and a lease expiry index. For rollback, disable recovery and revert the application code while retaining the additive columns, original retry scheduling and credit records. No push, deployment, production data access, payment or refund was performed.

## OPS-02 local verification

Fetched origin/main at 7fd7111 and confirmed that the Phase 1 branch already contained it. PAY-02 baseline checkpoint: 2b46f7f6367e7402a8bc2a6259e209026f70d77b.

Checkout callbacks now use the TCP peer by default instead of Express's global hop-count trust. The optional PAYMENT_CALLBACK_TRUSTED_PROXY_IPS list permits X-Real-IP only from explicitly configured peer addresses whose proxy overwrites that header. Leave it unset until the Railway ingress boundary has been validated. X-Forwarded-For is never used for the callback budget. A shared ingress peer can share the 20-request minute budget across clients. The 120-request per-process budget and the per-peer counters reset on the next window.

Each API process has two end-to-end callback jobs and two signed payment webhook jobs, with up to 16 simultaneous waiters per deduplicated job. Recovery retains its separate two-slot database-wide lease limit. The payment webhook accepts at most 16 KiB of JSON and returns sanitized parse errors. Provider response bodies are capped at 256 KiB and pending payment credits have PostgreSQL statement and lock deadlines. Valid callbacks for unknown PaymentIds still require the provider lookup because the existing callback contract supplies the provider payment ID and a pending local order is indexed by invoice. Unknown signed invoices are rejected before the provider lookup.

Observed in the loopback-only controlled MyFatoorah and isolated PostgreSQL run: OPS-02 passed 1 test with 0 failures. The run observed 38 upstream calls, a peak of five simultaneous calls (two callbacks, two signed webhooks, one recovery worker), zero checked-out connections while those provider replies were held, and a peak of four active and one waiting connection in the four-connection fixture during the saturation window. The 5,000-key in-memory probe admitted 120 entries. Sampled heap was 24,346,152 bytes before and 24,775,896 bytes afterward. This single sample includes runtime allocations and is not a long-running leak test. The suite verified input rejection, auth signature handling, proxy header isolation, deduplication, per-window reset, cancellation of oversized and timed-out provider replies, outage cleanup, credit lock timeout, exact credit totals and log/response redaction.

The isolated PAY-01 regression rerun passed 1 test with 0 failures. The PAY-02 rerun result could not be collected. Automatic review rejected polling the test command with an outbound telemetry report for dc.services.visualstudio.com, including with application HTTP restricted to loopback. No result from that rerun is claimed. API typecheck and build passed. The hosted Railway proxy boundary and provider delivery retries were not exercised. Callback and webhook limits are per process, not cross-replica. No production testing, push or deployment occurred.

## PAY-03 financial event security

Fetched origin/main at 7fd7111240ede6153c7c8700937f3d91b0ec8650. The Phase 1 branch already contained it. MyFatoorah Webhook V2 documents the signed fields and ordering in its Refund Data Model and Dispute Data Model. The implementation retains HMAC-SHA256 verification and append-only deduplication by a digest of authenticated fields. The delivery reference and timestamps are unsigned. They are neither persisted nor used to distinguish a replay. Partial and full amounts remain audit observations. No financial event mutates entitlement, changes the payment status or initiates a refund.

The reconciliation endpoint now requires the 15-minute reconciliationToken from POST /api/admin/login. Other admin endpoints retain their existing token contract. The financial token uses SESSION_SECRET and ADMIN_TOKEN, with a dedicated audience and subject. The event section supports eventLimit (1 to 100) and nextEventCursor with an indexed, microsecond-preserving cursor. An orderId filter only returns matched financial events. Dispute matching requires both provider invoice and payment ID, while refunds use the signed original invoice ID. Unknown and mismatched events remain unlinked in the global audit list. The additive database change is an event pagination index. Existing audit data is retained on rollback.

Local results: PAY-03 isolated PostgreSQL HTTP integration passed 1 test with 0 failures, including signed refund and dispute events, tampering, malformed and oversized bodies, duplicates and concurrent delivery, persistence failure, a dropped response after durable insert, graceful API shutdown and replay in a fresh process, partial and full refund values, out-of-order states, cross-account mismatches, unknown identifiers, token expiry and rejection, bounded pages at identical microsecond timestamps, and redaction. The same fixture verified the existing checkout and payment credit with a controlled provider response and confirmed both balances and Test99 access survived financial events unchanged. Reruns passed for isolated PAY-01 (1 test), OPS-02 (1 test), and MyFatoorah payment units (3 tests). API typecheck and build passed.

PAY-02's full post-OPS-02 rerun remains unverified. Automatic review previously blocked result collection because it detected unexpected outbound telemetry to dc.services.visualstudio.com even with application HTTP constrained to loopback. The termination-based PAY-02 fixture was not rerun in this turn. The earlier verified checkpoint remains recorded below. Hosted refund or dispute delivery was not exercised. The client-reported successful live checkout is baseline evidence for the prior checkout path.

Client decisions remain open for merchant identity and support channels, refund eligibility and processing timeframe, disposition of unused and already-consumed minutes, chargeback handling, and approved Arabic and English policies. This checkpoint implements no automatic customer balance or access changes for refunds or disputes. No push, deployment, production data access, real payment or refund occurred.

### Phase 1 checkpoint index

- PAY-01 implementation: b54512c1f6cc4d0c6e8bd71ad2314b2b4c44fdbb. Isolated PostgreSQL verification: 6206968537322105de50004ea0b2ce4ee1bb374c.
- PAY-02 and Word Games implementation baseline: 214a694473e43141b5607f49f6b04cd937a44021.
- PAY-02 recovery: 2b46f7f6367e7402a8bc2a6259e209026f70d77b.
- OPS-02 callback protection: 5ff4bcee527c7f64e0058d8afdce0272e583a66d.
- OPS-03 Tfadhloon: 4d91a6a24e73fe6b944864205a9ea88334532b47. Spy: f253fb410da43f2c9c33d24ea922893aaa72d292.
- OPS-03 integrated Word Games: 34448f0555a3470366a818d93c2565c2ca87146c. Standalone Forehead: 51671e25cd7a46b84442eca89f765d591fd39dc1 and 61fee0bcd2e4fd173a80eb3accdb698cce4f1bdc.
