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
