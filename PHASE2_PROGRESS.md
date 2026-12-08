# Dordor Phase 2 combined release record

**Local implementation verdict** — GAME-01 through GAME-05 have local implementation checkpoints. The combined candidate passed the permitted controlled checks below. Final database, protocol, locked build and hosted integration verification is open.

**Commercial launch verdict** — Hold the Phase 2 rollout. The client-reported live MyFatoorah purchase in the merchant portal is evidence for the existing checkout. Preserve that integration and keep automatic invoice recovery disabled until separately approved after sandbox verification.

## Candidate matrix and ancestry

| Repository | Local release source | Verified ancestry |
| --- | --- | --- |
| DorDorgames | `local/phase2-game05`, implementation tip `c0c6f2539f065b2001f9679a0db6ce1d5b239dae`, pre-consolidation HEAD `4dc564394f2f1d20d267aba4ebe5522add9ab5c8`. The consolidation commit adds release evidence and verification assets. | All 25 checkpoints checked with `git merge-base --is-ancestor`; see below. |
| Forehead | `local/phase2-game01` at `d81e62ccea712b61440a9d03b8c60c51ca326708` | `51671e25cd7a46b84442eca89f765d591fd39dc1` and `61fee0bcd2e4fd173a80eb3accdb698cce4f1bdc` are included. |
| Flashgames | `local/phase2-game04` at `41565218c463d54226ea0f609c83ea67c260f08e` | Base `f2e70cd213fd8db409832ef92d1d7f4eddef7b89` and hardening `d33d953a9e271dc097fd72096c1e9846c82e3f28` are included. |
| Spy, Tfadhloon standalone | Read-only GitHub metadata confirmed both private repositories use `main` by default. Integrated frontend source is in the DorDorgames candidate. | No synchronized local standalone release candidate. Historical recorded heads were Spy `3d11915a713845014d7479ffd6cf0d8d990deb32` and Tfadhloon `f892038a44ce33edf744090e6897d704548068a4`; do not treat them as current deployment HEADs. |

Central Phase 1 ancestry checked `b54512c`, `214a694`, `92c713e`, `6206968`, `2b46f7f`, `5ff4bce`, `bac4b19`, `4d91a6a`, `f253fb4`, `34448f0`, `269a621`. The Phase 1 payment and account libraries, central payment routes, and Dordor portal paths are unchanged in the Phase 2 diff. Room creation implementations and their current fixtures were inspected separately because these game paths changed.

| Finding | Verified central checkpoint ancestry | Implementation and evidence |
| --- | --- | --- |
| GAME-01 | `b1b583f`, `dc52b00`; standalone Forehead above | Room/player credentials, per-socket command ordering, membership and host role checks. Both credential codecs exercised. Final real PostgreSQL and WebSocket suites remain open. |
| GAME-02 | `13cefc9`, `bf911b5`, `6e05841` | Tfadhloon server owner and guest membership checks, service-only database grants and authorization migration, scoped polling. Four controlled tests passed. Real SQL authorization and staging voice remain open. |
| GAME-03 | `cc4558c`, `d276de0`, `a9df219`, `d13987d` | Unified Spy account flow, activation-owner authorization, scoped guests and filtered Firebase room API. Tests included in the eight Spy fixture assertions. Emulator, hosted rules and real session verification remain open. |
| GAME-04 | `6b5a7d3`; Flashgames implementation above | Upload and catalog authorization, bounded files, safe filenames, quotas and image-only serving. Loopback HTTP and filesystem passed with a symbolic-link skip. Locked dependency, SheetJS upgrade and deployment classification remain open. |
| GAME-05 | `e60279a`, `c0c6f25`, `4dc5643` | Spy synthetic bots gated by explicit host metadata and a server-provisioned room marker. Included in eight Spy assertions covering revocation, retries and simulated debit separation. Real migration and Test99 E2E remain open. |

## Fresh regression evidence

**39 passed, 1 skipped** across the final permitted test runs. Two GAME-01 credential codecs also passed an independent issuance, expiry, malformed-token and service-separation smoke check. Eleven changed Spy/Tfadhloon browser scripts passed `node --check`. Spy rules JSON parsed and contained room read/write denies. Parsing does not establish effective Firebase permissions.

| Evidence | Fresh result |
| --- | --- |
| Spy GAME-03/05 and Tfadhloon GAME-02, plus Phase 1 host alias/permanent access | 16 passed (8 Spy, 4 Tfadhloon, 4 alias/access). Controlled data, authentication or fetch adapters. |
| Phase 1 mock provider, session/notice and rules units, integrated Word Games client | 15 passed. MyFatoorah 3, session time 2, notices 2, Tfadhloon game rules 7, integrated Word Games request retry 1. The notice bundle initially failed because importing the pool requires `DATABASE_URL`; rerun passed with an intentionally unusable loopback DSN and mocked provider fetch. No database was contacted. |
| Standalone Forehead client | 1 passed. Protected room creation request key reused after a simulated lost response. |
| Flashgames | 3 passed and 1 skipped. Loopback HTTP and filesystem on temporary data using existing workspace dependencies. Windows prevented symbolic-link creation. Multer tested 2.4.0, lockfile 2.1.1. |
| Actual browser polling functions under virtual timers | 4 passed with synthetic zero and 2.5-second network latency. No hosted load or timing evidence. |

Phase 1 historically passed real isolated PostgreSQL PAY-01, PAY-03, OPS-02, integrated Word Games, Spy with a controlled Firebase adapter, Tfadhloon activation with a second PostgreSQL database and migration replay. Those are historical integration results. The combined Phase 2 candidate has no fresh database-backed payment, activation, concurrency, debit or WebSocket pass. Spy's final controlled fixture covers the simulated debit path only.

### Blocked and outstanding commands

The previously rejected Windows result collection named unexpected external Microsoft telemetry with an unknown payload, specifically `dc.services.visualstudio.com` for PAY-02. The relevant Windows invocations were the bundled `node --require dordor-phase1-test-output/local-network-only.cjs --test dordor-phase1-test-output/verify-pay02.test.cjs` PAY-02 test process, and `node dordor-phase1-test-output/run-game01-local.cjs game01 game01-legacy word` for Word Games. Subsequent combined type-check/build result collection was also rejected. Exact full wrapper invocation for the original PAY-02 review was not retained. Earlier clean installs encountered Windows pnpm symlink/mkdir `EPERM`. None of these operations was repeated here.

See [approved Linux runner commands](tests/PHASE2_APPROVED_RUNNER.md) for clean locked installs/builds, PostgreSQL and WebSocket fixtures, final migration replay, Supabase privilege SQL, Firebase rules emulator and browser commands. Still required:

- Final Linux locked installs, target builds and type checks for the actual deployment repos. Re-run Flashgames on its locked Multer version, with symbolic links. Upgrade and lock SheetJS to an approved patched release for CVE-2023-30533 and CVE-2024-22363. Worker isolation and deadlines reduce exposure and do not resolve the vulnerable dependency.
- Real PostgreSQL schema, payment, room activation, idempotency and debit tests. Both GAME-01 WebSocket suites, timed host handover and character/charades roles. GAME-01’s initial integrated fixture failed before its setup was corrected; the corrected suite has no verified integration pass.
- Supabase SQL fixture plus hosted RPC, grants, publication and voice verification. Firebase emulator client denial and staging service account verification with effective rules and separate synthetic Test99 account tests. Stage the actual standalone browser bundles.
- MyFatoorah sandbox recovery, callback and signed financial-event scenarios with the intended merchant configuration. API-only reconciliation operator workflow remains a Phase 1 open gate if browser finance operations are required. Policy approval for merchant/support details, refunds, consumed minutes, chargebacks and Arabic/English disclosures remains separate.

## Migration and configuration inventory

| Surface | Required action |
| --- | --- |
| Central PostgreSQL | API bootstrap in `lib/db/src/index.ts` runs transactionally at startup. Verify the Phase 1 host entitlement/login alias and active-session fields, auth sessions/rate limits, payment checkout and recovery/backoff/lease columns and indexes, financial audit table and indexes, Word Games room request table and room access changes, and central Spy/Tfadhloon activation tables. The separate `artifacts/api-server/supabase/migrations/0001_create_hosts_table.sql` and `0002_create_payments_table.sql` are legacy Supabase migrations, not substitutes for the central bootstrap. Rehearse lock duration and rollback with production-sized synthetic data. |
| GAME-01 / Forehead PostgreSQL | Reuses `forehead.players.session_token`; no new GAME-01 DDL. Ensure integrated and any deployed standalone backend schema has that column and appropriate stable service secret. |
| Tfadhloon Supabase | Apply `artifacts/api-server/src/games/tfadhloon/supabase-room-activation.sql` if absent, then `supabase-room-authorization.sql` in the same Tfadhloon Supabase project. The latter closes direct browser table/view/RPC access and removes private room tables from the Realtime publication. Confirm all deployed RPCs and roles, inherited grants and publication configuration against the representative hosted schema. Keep service access scoped to the intended project. |
| Spy Firebase RTDB | Coordinate `artifacts/spy-game/firebase-spy-room.rules.json` with the central API and ported client. Merge at scoped paths and verify effective ancestor grants, obsolete descendants and unrelated rules. Verify service account access only on the intended project. |
| GAME-05 central PostgreSQL | Bootstrap adds `public.hosts.spy_test_bots_allowed BOOLEAN NOT NULL DEFAULT FALSE`. No migration grants the flag. Existing `permanent_test_access` remains independent. |
| Flashgames | No SQL migration. Configure private persistent `FLASH_UPLOAD_DIR` / `FLASH_DATA_DIR`, a single writer and a volume with hard-link support. Preserve approved legacy catalog and media paths. |

### Authorized Test99 configuration

After applying and verifying the additive column in the intended environment, an authorized operator obtains the existing Test99 account's verified immutable `public.hosts.id` through the approved account workflow. Do not infer it by nickname or substitute a display identifier. No production UUID was looked up or recorded here. Use a parameterized statement with the verified UUID, and verify exactly one affected row before committing.

```sql
UPDATE public.hosts
SET spy_test_bots_allowed = TRUE
WHERE id = $1::uuid
RETURNING id, permanent_test_access, spy_test_bots_allowed;
```

Leave `permanent_test_access` untouched. Start a fresh Spy room after granting. Revoke with the same predicate and `SET spy_test_bots_allowed = FALSE`; an affected room retires its synthetic round on observation. Verify hosting with no debit and bot ownership separately.

| Config | Release handling |
| --- | --- |
| Central Railway | Verify `DATABASE_URL`, `SESSION_SECRET`, `CLIENT_ORIGIN`, `PORT`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_TOKEN`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_ALLOWED_HOSTNAMES`. Review `DB_POOL_MAX` (default 10 per API process), `DB_CONNECT_TIMEOUT_MS`, `DB_IDLE_TIMEOUT_MS`. Leave `PAYMENT_CALLBACK_TRUSTED_PROXY_IPS` unset until ingress verification. |
| Checkout | Preserve `MYFATOORAH_API_TOKEN`, `MYFATOORAH_API_BASE_URL`, `MYFATOORAH_WEBHOOK_SECRET`, `PAYMENT_APP_URL`, `PAYMENT_API_URL`. Keep `MYFATOORAH_INVOICE_RECOVERY` unset or false until separately approved. |
| Central game services | Verify `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SECRET_KEY`, `SPY_FIREBASE_DATABASE_URL`, `SPY_FIREBASE_CLIENT_EMAIL`, `SPY_FIREBASE_PRIVATE_KEY`. Service credentials stay server-side. |
| Browser builds | Portal/Word Games `VITE_API_BASE_URL`; portal `VITE_TURNSTILE_SITE_KEY`; integrated Word Games `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Spy and Tfadhloon must resolve `window.DORDOR_API_ORIGIN` or the intended source default. Flashgames uses `VITE_API_URL`; `FLASH_ADMIN_TOKEN` stays on the Flashgames API and is entered by authorized operators. |

## Deployment synchronization and compatibility

| Repository | Sync and verify |
| --- | --- |
| DorDorgames | Single central candidate for Railway `artifacts/api-server` and PostgreSQL bootstrap. Railway config builds via `build:api`, probes `/api/healthz`. Root Vercel config builds `artifacts/doordoor`. Confirm actual service/project bindings and domains; build integrated `artifacts/forehead-guess` only if a domain is bound to it. Preserve checkout origins/config. |
| Forehead | Publish the synchronized standalone `artifacts/forehead-guess` build and central Word Games API as a pair. If the standalone API is actually deployed, deploy its same-checkpoint API with the corresponding client and stable secret. Confirm alias ownership for Guess Your Word, Guess the Character and Charades. Existing rooms lack the new player credential, and process-local socket state and timed 90-second host handover need staging proof. |
| Spy | Port `artifacts/spy-game/public/auth-guard.js`, `spy-core.js`, changed lobby/gameplay/final-results scripts and associated HTML from the central candidate into the actual standalone branch. Its main Vercel config builds `artifacts/spy-game`. Cut over with the central API and Firebase rules. Legacy rooms lack central activation or guest credentials. Spy host controls stay with the verified owner; anonymous promotion is removed. Presence can expire while backgrounded. A guest needs the same tab/session credential until it expires or is revoked. |
| Tfadhloon | Port changed `artifacts/tfadhloon/public/` assets, principally `supabase-client.js`, homepage/lobby/gameplay and `voiceChat.js`, to the actual standalone branch. Confirm Vercel project and API origin, including removal of any legacy API rewrite from the actual path if necessary. Deploy with the central API and Supabase migrations. Drain legacy rooms and guest records without scoped credentials. Host controls follow the activated owner. Test expired/revoked guests, browser visibility, language changes, concurrent joins and PeerJS discovery, audio, leave and reconnect. |
| Flashgames | Separate API/browser deployment tied to its own candidate. Source has Vercel SPA and Replit configuration. Live deployment is unconfirmed and no central portal integration was found in the inspected source. Require a coordinated API/browser rollout with its own auth, volumes and lockfile gates if deployment is confirmed. |

## Polling and Railway capacity

| Loop | Current behavior | Nominal per connected foreground client |
| --- | --- | --- |
| Spy snapshot and presence | Snapshot loop schedules 1.2 s after each response; presence schedules after 8 s. Both run immediately on start and stop on auth/not-found responses. Separate loops can overlap. | About 50 snapshots and 7.5 heartbeats/minute. At 100 clients, about 96 requests/s before commands and auth refresh. |
| Tfadhloon snapshot and voice | Snapshot loop schedules after 1.5 s; voice heartbeat schedules after 5 s only when voice presence is active. Snapshot change callback also queues a page refresh, which can issue another read. | About 40 snapshots/minute plus up to roughly another 40/minute if every poll changes, and 12 voice heartbeats/minute with voice active. At 100 clients with voice, about 87 requests/s baseline before refreshes/commands. |

The committed virtual-timer fixture measured 50/8 Spy and 40/12 Tfadhloon snapshot/presence requests in the first 60 seconds at zero latency. At 2.5 seconds simulated latency it measured 17/6 and 15/8 respectively. Each loop maintained one in-flight request and the pair peaked at two. The Tfadhloon model intentionally forced a change per snapshot and counted callbacks, not the extra page refreshes. The fixture does not measure browser throttling, provider performance, server CPU or Railway charges.

Current code has fixed retry intervals after transient failure, no exponential backoff/jitter and no explicit background pause. Browser timer throttling and suspension vary. Tfadhloon visibility/focus refresh can add bursts. Spy's visible gameplay timer can request phase advance as often as once every 500 ms per client near expiry until it observes the next snapshot, with that command outside the polling single-flight guard. Treat synchronized transitions, transient failure retry bursts, and high-tab counts as open capacity findings. Verify visible and hidden tab behavior. Background throttling can exceed Spy's 20-second presence grace or Tfadhloon's 15-second voice lease. Forehead remains WebSocket-based with 25-second heartbeat membership checks and process-local room state.

Spy snapshot/command flow reads Firebase plus queries central PostgreSQL for activation/grants. Hosts also resolve account/session. Commands may read/conditionally write Firebase more than once on ETag contention, but the game route does not hold a checked-out central client across Firebase requests. Tfadhloon guest snapshot reads membership, game/players and current round from Supabase, plus central activation. A Tfadhloon write, including a voice heartbeat, holds a central client and activation-row lock while remote work completes. Lock wait is bounded at 3 seconds once a connection is acquired; Supabase requests have a 5-second deadline each. A long running multi-request handler can therefore occupy a connection across multiple remote calls. At 100 voice-active clients, 20 presence writes/s with 250 ms average connection hold imply 5 occupied connections on average before other traffic; 500 ms implies 10. These are planning estimates, not measured Railway utilization.

Staging must measure request/response size, application p50/p95/p99, error/refresh rates, Firebase CAS retries, database waiters, CPU, memory, outbound network, and payment callback/recovery latency under concurrent play. Establish safe limits and burst behavior before rollout. Consider phase-advance deduplication, reuse of Tfadhloon snapshots, and background/backoff policy if the acceptance load is not met. Railway exposes service resource metrics; application latency and pool waits need application instrumentation.

## Dependency-ordered staging, cutover and rollback

1. Record deployed API/client revisions, project aliases, effective rules, SQL grants and database recovery points. Pin the three local candidates and prepare the standalone ports and SheetJS upgrade for review. Keep production recovery disabled.
2. On the approved runner perform locked builds, all real database/WebSocket and SQL rules checks, and Flashgames locked/link tests. Rehearse SQL bootstrap upgrade and old-app rollback against representative synthetic data. Prepare the authorized Test99 UUID-specific grant for staging.
3. Apply additive central schema and Tfadhloon Supabase migrations in staging. Validate grants/rules in the emulator and staging, including Firebase parent rules. Stage central API and corresponding browser bundles as one coordinated service cutover with isolated provider configuration.
4. Run login, Test99 entitlement and synthetic-mode checks, idempotent room creation, host/guest desktop/mobile flows, timeouts, disconnect, voice, background and legacy-room checks. Run bounded staging load including payment callbacks. Validate MyFatoorah sandbox recovery and signed financial events separately. Obtain operational and commercial approval.
5. For any approved production release, schedule schema work and staged traffic checks. Drain incompatible rooms, coordinate central API, per-game clients and effective rules, then observe authorized non-mutating smoke checks. Preserve existing payment secrets and callback routes. Any later recovery enablement requires separate approval.
6. Rollback disables invoice recovery first. Pause affected game traffic and restore compatible client/API pairs. Retain additive schema, grants needed by remaining new replicas, ledgers and durable activation rows. Do not reopen broad direct browser grants to support an old client; keep the affected game paused if a secure compatibility plan is unavailable. Record and reverse only authorized configuration changes. If a financial database restore is unavoidable, reconcile merchant evidence before resuming writes to prevent double credit.

No live accounts, production data, payments, refunds, pushes or deployments were used. Approval restrictions were respected and Phase 3 was not started.
