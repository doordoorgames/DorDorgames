# Dordor Phase 1 release candidate

**Local engineering verdict** — The combined implementation passed the executable local checks listed below. Reproducible installation, the final PAY-02 rerun, and hosted integration validation remain open.

**Commercial launch verdict** — Hold rollout. Confirm hosted deployment bindings, synchronize the game clients, finish staging gates, and obtain explicit release and policy approval. The client reported that a live plan purchase appeared in the MyFatoorah merchant portal. This is baseline evidence for the existing checkout.

## Candidate and checkpoints

The validated platform implementation tip is `bac4b1982c2dff0a1d836dcf07f171e5ebd134cf` on `local/phase1-remediation`. The consolidation commit changes this document only. The workspace Forehead tip is `61fee0bcd2e4fd173a80eb3accdb698cce4f1bdc` on `local/phase1-room-client`. Git ancestry checks confirmed that every listed checkpoint exists and is included in its candidate. Public origin/main fetches were read-only. Platform origin/main was `7fd7111240ede6153c7c8700937f3d91b0ec8650` and Forehead origin/main was `42fd37529b21053847ae01a532c9662e07c03ef1`.

| Scope | Checkpoint |
|---|---|
| PAY-01 account writes | `b54512c1f6cc4d0c6e8bd71ad2314b2b4c44fdbb` |
| Initial payment recovery and Word Games transaction | `214a694473e43141b5607f49f6b04cd937a44021` |
| Early progress checkpoint | `92c713e6d13ea9d346d22b04651ef7554a040217` |
| PAY-01 isolated PostgreSQL evidence | `6206968537322105de50004ea0b2ce4ee1bb374c` |
| PAY-02 recovery | `2b46f7f6367e7402a8bc2a6259e209026f70d77b` |
| OPS-02 callback protection | `5ff4bcee527c7f64e0058d8afdce0272e583a66d` |
| PAY-03 financial event security | `bac4b1982c2dff0a1d836dcf07f171e5ebd134cf` |
| OPS-03 Tfadhloon | `4d91a6a24e73fe6b944864205a9ea88334532b47` |
| OPS-03 Spy | `f253fb410da43f2c9c33d24ea922893aaa72d292` |
| OPS-03 integrated Word Games | `34448f0555a3470366a818d93c2565c2ca87146c` |
| OPS-03 standalone Forehead | `51671e25cd7a46b84442eca89f765d591fd39dc1`, `61fee0bcd2e4fd173a80eb3accdb698cce4f1bdc` |

## Combined verification

| Check | Result |
|---|---|
| Isolated PostgreSQL | Seven fixtures passed, zero failures. PAY-01, PAY-03, OPS-02, integrated Word Games, Spy with a controlled Firebase REST adapter, Tfadhloon with the real migration SQL on a second isolated PostgreSQL database, and migration replay. |
| Unit tests | Eighteen passed, zero failures. MyFatoorah (3), session time (2), notice handling (2), host alias and permanent access (4), Tfadhloon game rules (7). |
| Client request contract | Two passed, zero failures. Integrated Word Games and standalone Forehead used their own generated API clients against controlled fetch responses. |
| API, portal and both Word Games frontends | Type checks and builds passed with the existing local dependency trees and synthetic public configuration. These are build tests, not clean installation evidence. |
| Clean platform installation | A fresh Git archive with Node 24 and pinned pnpm 9.15.9 reached dependency linking. `pnpm install --frozen-lockfile` failed with `ERR_PNPM_EPERM: operation not permitted, symlink` on the Supabase workspace dependency, before the clean build could run. |
| Clean standalone Forehead installation | A fresh archive failed bootstrapping pinned pnpm 10.15.0 with `EPERM: operation not permitted, mkdir` under the pnpm tools directory. `wsl.exe --list --quiet` returned `Wsl/E_ACCESSDENIED`. No Docker executable was available. |
| PAY-02 final combined rerun | Blocked here. The previous approval review rejected polling the termination-based fixture with: “Even the loopback-only test runner still triggers outbound telemetry to dc.services.visualstudio.com; its payload is not established or authorized for disclosure, so this external egress remains blocked.” No alternate authorized runner was available and the rejected execution was not retried. PAY-02 passed at its earlier checkpoint. |

Final OPS-02 measurement observed 38 upstream calls, five simultaneous calls (two callbacks, two signed webhooks, one recovery worker), no checked-out database connections during the held upstream barrier, and a four-connection pool with a peak of one waiter. That run admitted 120 of 5,000 synthetic limiter keys. Callback and webhook limits are per API process. The recovery cap is database-wide, at two leased orders. The Railway ingress trust boundary remains unverified.

### Migration evidence

The migration fixture bootstrapped the pre-Phase-1 schema and seeded 1,000 synthetic payments plus a host, room and host player. The current bootstrap preserved the checked rows and ledger digest and reran idempotently. Re-running the old bootstrap after the upgrade preserved both the old records and a new financial audit row. This exercises schema rollback compatibility, not a full old application browser regression.

An intentional payments-table reader lock made the bootstrap wait for AccessExclusiveLock. Total bootstrap time with that induced wait was 330 ms and immediate reapply took 23 ms. These are fixture timings, not a measurement of production lock hold time. The bootstrap runs transactionally at API startup. Validate on production-sized staging data because startup schema work can block concurrent traffic. Retain the additive scheduling fields and indexes, financial event table and index, Word Games request table, and both room activation tables on application rollback. Apply the Tfadhloon Supabase RPC migration separately in its own project before the new API serves Tfadhloon hosting.

### Admin behavior

The local API fixture exercised expiration, invalid tokens, bounded pages and scoped order lookup. The existing browser login stores only the legacy admin token, and the browser admin dashboard has no financial report consumer. It therefore does not obtain, use or refresh the financial token as a browser workflow. Legacy admin UI was preserved. For an authorized operator, the current workflow is API login to obtain the 15-minute `reconciliationToken`, use it for the read-only report, then reauthenticate when it expires. If browser reconciliation is required for launch, that is an outstanding UI integration gate.

## Source to deployment mapping

| Deployment surface | Source and synchronization |
|---|---|
| Dordor portal at dordor.games and www.dordor.games | `doordoorgames/DorDorgames`, root `vercel.json` builds `artifacts/doordoor`. Confirm the actual Vercel project, aliases, root directory and deployment branch in the dashboard. |
| Central Railway API | Same `DorDorgames` candidate, root `railway.json` builds `artifacts/api-server` and `lib`. It serves the core `/api`, `/forehead/api`, `/tfadhloon/api`, and `/spy/api` routes. The expected public API host is `dordorgames-production.up.railway.app`. Validate the actual Railway project, branch and health check. |
| Guess Your Word, Guess the Character and Charades | Standalone `doordoorgames/Forehead`, root Vercel build for `artifacts/forehead-guess`, local project metadata name `forehead`. Synchronize its candidate separately from the platform API. Confirm all three domain aliases and whether any are actually built from the platform's integrated `artifacts/forehead-guess`. |
| spy.dordor.games | Private `doordoorgames/Spy`, local Vercel metadata name `spy`. GitHub read access showed head `3d11915a713845014d7479ffd6cf0d8d990deb32`. The Spy client change is currently in `DorDorgames/artifacts/spy-game/public/spy-core.js` at `f253fb4`, with no standalone checkpoint. Port and build the client on the actual deployment branch and coordinate with the central API and Firebase rules. |
| tfadhloon.dordor.games | Private `doordoorgames/Tfadhloon`, local Vercel metadata name `tfadhloon`. GitHub read access showed head `f892038a44ce33edf744090e6897d704548068a4`. Port `artifacts/tfadhloon/public/supabase-client.js` and `tfadhloon-homepage.js` from `4d91a6a` to the deployed branch. Verify the browser targets Railway `/tfadhloon/api`; the monorepo Vercel file also contains a legacy API rewrite. |
| Firebase RTDB and Tfadhloon Supabase | Spy rules are in `artifacts/spy-game/firebase-spy-room.rules.json`. Merge the scoped rules into the correct Firebase project only after staging verifies ancestor grants and guest flow. Tfadhloon migration is `artifacts/api-server/src/games/tfadhloon/supabase-room-activation.sql`. These are external changes separate from Git deployment. |

Deployment dashboard bindings and private Git write access were outside this local verification. The private head reads did not modify the remotes.

## Configuration gates

| Surface | Names and verification |
|---|---|
| Railway base | Verify `DATABASE_URL`, `SESSION_SECRET`, `CLIENT_ORIGIN`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `ADMIN_TOKEN`. Preserve working `TURNSTILE_SECRET_KEY` and `TURNSTILE_ALLOWED_HOSTNAMES`. Confirm `PORT` and the current health check. Review optional `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS`, `DB_IDLE_TIMEOUT_MS`. Keep `PAYMENT_CALLBACK_TRUSTED_PROXY_IPS` unset until the allowed peer and forwarded-header behavior are verified. |
| Railway checkout | Preserve the working `MYFATOORAH_API_TOKEN`, `MYFATOORAH_API_BASE_URL`, `MYFATOORAH_WEBHOOK_SECRET`, `PAYMENT_APP_URL`, `PAYMENT_API_URL`. Keep `MYFATOORAH_INVOICE_RECOVERY` unset or false pending validation. Use distinct sandbox credentials and origin configuration on staging. |
| Railway game services | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SECRET_KEY`, `SPY_FIREBASE_DATABASE_URL`, `SPY_FIREBASE_CLIENT_EMAIL`, `SPY_FIREBASE_PRIVATE_KEY`. Store server credentials only in the appropriate Railway environment. |
| Vercel | Portal and Word Games API setting `VITE_API_BASE_URL`; portal public CAPTCHA setting `VITE_TURNSTILE_SITE_KEY`. Integrated Word Games build requires `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Standalone Forehead only references `VITE_API_BASE_URL`. Spy and Tfadhloon use a browser configuration override `window.DORDOR_API_ORIGIN` or the source default. Verify the staged bundles resolve to staging before opening them. |
| MyFatoorah and external database consoles | Verify V2 signed payment, refund and dispute events, callback URL and webhook delivery retry settings in the intended merchant account. Verify Firebase RTDB namespace and rules, the dedicated service account's required database access, and the Supabase service role's RPC permissions. |

## Checks requiring authorized access

- Provide an approved isolated Linux CI or equivalent runner with a supported clean package installation and telemetry policy that permits the exact PAY-02 test. Run the combined suite there from both candidates.
- Provide read-only Railway and Vercel project access, or screenshots of project bindings, domains, branches, build roots, API origins and environment variable names. The corresponding repo owner must grant Git access to stage the Spy and Tfadhloon client ports. Do not share secret values in chat.
- Provide a staging Railway database and environment with an approved synthetic baseline of representative size, plus staging Firebase RTDB and Supabase projects. Use staging-only DB administration for migrations, rules and RPC validation, and a staging service account configured through the secret manager.
- Provide authorized MyFatoorah sandbox access, including a token with V2 invoice and V3 payment inquiry capability, configured signed webhooks, and delivery logs or approved sandbox event deliveries for payment, refund and dispute events. Validate the credentials and event configuration in the sandbox only. Confirm production webhook configuration separately through read-only dashboard evidence.
- Confirm whether API-only financial reconciliation is acceptable for launch. Approve merchant identity and support contacts, refund eligibility and timing, unused and consumed minute treatment, chargebacks, and Arabic and English policies separately from the technical checks.

## Ordered rollout and rollback

1. Pin both candidate SHAs, synchronize Spy and Tfadhloon client branches, capture current deployment revisions/rules and route bindings, and confirm point-in-time recovery for the database. Keep recovery disabled.
2. In an approved runner, clean-install and build the candidate repositories and run the complete combined regression suite. Validate the staged browser bundles against staging API origins, including Test99, normal guest joins, and room-creation retries.
3. In staging, rehearse central PostgreSQL bootstrap and rollback on production-sized synthetic data. Measure lock waits and deployment health. Apply the Supabase migration to the staging project and verify the RPC grants and ownership compensation. Exercise staged Firebase rules with old and new clients, including guest access and rejection of unauthorized room creation.
4. Stage the API first with recovery disabled. Check health, login, payment reads and each game API. Then stage the portal and game clients against it. Coordinate the Spy client and rules cutover, because the scoped rules disallow legacy browser room creation.
5. Exercise MyFatoorah sandbox success, missing callback/webhook recovery, duplicate and delayed events, signed refund/dispute audit delivery, and operator lookup. Enable recovery in staging only for the authorized verification. Check Railway's actual proxy peer behavior before considering forwarded callback IP trust.
6. Obtain explicit release approval. Schedule production database schema work in a window that accounts for startup lock waits. Apply the approved Supabase migration and coordinate Firebase rules and frontend deployment. Roll out central API with recovery disabled, then publish the synchronized clients. Use approved non-mutating production smoke checks and observe payment reconciliation, callback errors, room setup and guest joins. Enable recovery only after sandbox proof and explicit approval.
7. To roll back, disable recovery first, restore the recorded client/API versions in a compatible order, and restore prior scoped Firebase rules alongside an old Spy client if required. Retain additive schema, invoices, room activation and audit records. Keep the Supabase RPC available while any new API replica still depends on it. Use the recorded deployment mappings and traffic cutover checks before resuming normal hosting or checkout. If a database restore is required, reconcile gateway evidence before serving writes to avoid duplicate credit.

This validation used no production data, live payments, refunds, pushes or deployments.
