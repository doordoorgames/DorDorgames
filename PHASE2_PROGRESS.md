# Phase 2 GAME-01 progress

## Local checkpoints

| Repository | Phase 1 base | GAME-01 implementation |
| --- | --- | --- |
| DorDorgames | `269a621c6bd8375cbbfd4c6a9fc02d8a24e02c41`, including `bac4b1982c2dff0a1d836dcf07f171e5ebd134cf` | `b1b583f50beb434978095e8d534e013373b22af2` |
| Forehead | `61fee0bcd2e4fd173a80eb3accdb698cce4f1bdc` | `d81e62ccea712b61440a9d03b8c60c51ca326708` |

Both branches are named `local/phase2-game01`. The latest inspected origin/main references were ancestors of the respective Phase 1 bases. At resumption all GAME-01 implementation and fixture files were staged, and neither implementation commit existed. The staged fixture whitespace check was the last recoverable commit gate. Fixed those whitespace errors, reran the check and committed both trees.

## Findings and implementation

- The WebSocket join previously accepted a player identity supplied by the client. Both room APIs now issue signed room and player credentials when creating or joining a room. Sockets resolve player identity and room membership from PostgreSQL, and each command checks the bound identity against current membership.
- Credentials expire after 12 hours. A cleared or rotated player generation invalidates an existing credential. Active sockets recheck membership on commands and heartbeat. Credentials are returned only in the create/join response, which uses `Cache-Control: no-store`. The browser stores them in session storage and omits them from URLs and room listings.
- Each connection receives its own challenge. Commands require a consecutive sequence and the bound room. Commands for the same room are serialized within the current game-server process, including reconnect and host handover. Frames have a 16 KiB limit, and each connection has a bounded pending-message queue.
- Existing room host and game-specific role checks now use the authenticated player. The standalone DYKM asker change requires current room-host authority. Central room creation still uses account authorization and the Phase 1 transaction. An idempotent replay resolves the original player's generation without another debit.
- The implementation reuses `forehead.players.session_token`. No new migration is included. The standalone backend requires a stable `SESSION_SECRET` of at least 32 characters, and the integrated backend uses its existing setting.
- The frontend and API protocol revisions must be released together. Pre-change rooms have no issued credential, so allow those rooms to finish before cutover. Game state and room serialization remain process-local. Multi-replica game operation is outside this checkpoint's verification.

## Observed verification

| Check | Result |
| --- | --- |
| Credential codec smoke check | Passed on both implementations during the interrupted turn. Checked issuance, parsing, expiry, malformed credentials and rejection of credentials from the other service. |
| Earlier type checks and builds | API and frontend type checks passed for both repositories on intermediate snapshots. The integrated API build and standalone API and frontend builds passed on intermediate snapshots. |
| Integrated frontend build attempt | Vite reported ENOENT for a tracked asset omitted from the sparse worktree. Hydrated the needed tracked files. A subsequent execution result was blocked. |
| Final candidate build/typecheck results | Automatic review rejected collection for the final commands. The review cited unexpected telemetry to an external Microsoft endpoint with an unknown payload. Final results are unverified. |
| Real PostgreSQL and WebSocket regression | The initial integrated fixture reported a failure before any successful suite result. Corrected fixture setup and added cleanup and a full guest-ready flow. Automatic review blocked execution-result collection on the local runner, citing the same unapproved external telemetry. The corrected fixtures and the Word Games activation/debit regression have no verified pass from this turn. |
| Git checkpoint checks | `git diff --cached --check` passed in each repository before its implementation commit. |

## Remaining verification

Run both `game-session.integration.test.ts` suites on an approved local runner, with separate synthetic PostgreSQL databases and no external egress. The tests expect `GAME01_TEST_DATABASE_URL` to point to loopback database `dordor_phase1_test` for integrated Word Games or `dordor_game01_legacy_test` for standalone Forehead. Run the existing integrated room creation, idempotency and debit fixture and final frontend/API type checks and builds on the two implementation SHAs. Provider-backed character and charades roles and timed host handover still need end-to-end coverage. Confirm valid host and guest reconnection in staging before release. No pushes, deployments, production reads or live financial operations were performed for GAME-01.

## GAME-02 — Tfadhloon

- Branched `local/phase2-game02` from DorDorgames `dc52b00b00acff8e4174e35e5d7608ba86bdb6ce`, containing GAME-01 `b1b583f50beb434978095e8d534e013373b22af2`. Standalone Forehead remains at `d81e62ccea712b61440a9d03b8c60c51ca326708`.
- Implementation checkpoint `13cefc9574351ac127a75a7934bda6476fb060e0`. Coverage checkpoint `bf911b573872876bc98cfa8d306767bf6a2c4d65`.
- The API derives room ownership from the completed Phase 1 activation and the authenticated host account. Guest operations resolve server-generated, hashed, room-scoped, 12-hour credentials. Host management gates cover settings, start, turn advancement, award, end and removal. Room creation and compensation retain their existing Phase 1 implementation. Guest leave revokes only the authenticated guest by removing their membership. Arbitrary status updates are excluded from settings; separate reset and room-delete routes are absent.
- Gameplay writes share a per-room activation-row lock and Supabase requests have deadlines. Join and guest removal update membership and order atomically in SQL. Existing multi-request Supabase gameplay handlers are serialized by the API but are not a single remote transaction.
- The browser replaces anonymous Supabase room and voice subscriptions with membership-checked API polling. Public previews expose only status and language. Snapshots select safe player fields and expose server-derived viewer identity. PeerJS audio remains peer-to-peer and incoming calls are restricted to discovered room peers.
- Controlled tests passed 4/4 using `node --test artifacts/api-server/src/games/tfadhloon/lib/room-access.fixture.test.mjs`. They exercise owner and guest gates, route coverage, lock release, cross-room denial, duplicate names across fixtures, invalid/expired/revoked credentials, and browser storage and answer identity. All five changed browser scripts passed `node --check`; staged diff whitespace checks passed with CRLF allowed. The fixture mocks databases, account authentication and browser fetch. It does not establish database locking, real payments, live room behavior, or SQL enforcement.
- PostgreSQL migration and privilege fixture were authored but not executed. The prior automatic review rejected the local PostgreSQL runner and final build/type-check command results over unexpected external Microsoft telemetry with an unknown payload. Those operations were not repeated. Real PostgreSQL concurrency, Phase 1 Tfadhloon activation/debit and Test99 behavior, final type checks/builds, hosted Supabase and browser end-to-end verification remain open.

### GAME-02 migration and release gates

Apply `supabase-room-activation.sql` first wherever it is absent, then apply `supabase-room-authorization.sql` in the Tfadhloon Supabase project. The latter adds guest credential and voice presence fields, adds service-only join and removal RPCs, denies browser table/column access and known gameplay RPCs, revokes dependent view access, and removes private room tables from the Realtime publication. Check publication configuration and inventory deployed RPCs, views, inherited grants and the service role before release because the repository does not contain the hosted schema or all historical gameplay definitions. Run `supabase-room-authorization.test.sql` in the disposable `dordor_game02_test` database against a representative schema. No central data migration is introduced.

Verify the actual Tfadhloon frontend deployment source and synchronize its browser assets with the API and migration. Drain legacy rooms before the coordinated cutover. Rooms without a completed central activation and guest memberships created without a credential cannot reconnect to the new API. Verify synthetic owner and guest flows, two-room isolation, guest removal, concurrent requests, voice, Test99, and activation debit safety in an approved environment. No push, deployment, production access or financial transaction occurred.
