# Phase 2 approved Linux verification runbook

Run from clean copies of the candidate SHAs in the release record. Use Node 24, a disposable PostgreSQL cluster bound to loopback, a separate Firebase demo project, and sandbox-only provider credentials. Run on a runner explicitly approved for the previously blocked operations. Enforce network isolation for database and emulator fixtures at the runner level. Keep the MyFatoorah sandbox verification in a separate approved job. Never load production connection strings or browser configuration.

## Clean locked install and build

Use Corepack or the runner's provisioned pnpm. Set only synthetic values for frontend build-time variables or the approved staging origin. The integrated Word Games Vite build expects `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Vite also consumes the project-specific public API and CAPTCHA variables listed in the release record.

```bash
# DorDorgames root
corepack pnpm@9.15.9 install --frozen-lockfile
corepack pnpm@9.15.9 run typecheck
for app in api-server doordoor forehead-guess spy-game tfadhloon; do
  corepack pnpm@9.15.9 --dir "artifacts/$app" run build
done

# Forehead root
corepack pnpm@10.15.0 install --frozen-lockfile
corepack pnpm@10.15.0 run typecheck:libs
corepack pnpm@10.15.0 --filter @workspace/forehead-guess run typecheck
corepack pnpm@10.15.0 --filter @workspace/forehead-guess run build

# Flashgames root. The source has no packageManager pin; record the selected pnpm.
corepack pnpm@10.15.0 install --frozen-lockfile
corepack pnpm@10.15.0 run typecheck
corepack pnpm@10.15.0 --dir artifacts/api-server run build
corepack pnpm@10.15.0 --dir artifacts/flash run build
env -u FLASH_TEST_DEPENDENCY_ROOT node --test artifacts/api-server/src/routes/upload.fixture.test.mjs
```

For Spy and Tfadhloon, build the actual synchronized standalone deployment branches after porting the integrated clients. Spy's checked-in Vercel command is `pnpm --filter @workspace/spy-game build`. Tfadhloon's standalone root Vercel config was absent in the read-only lookup. Confirm its dashboard project root, build command and output before declaring its build reproducible.

## Real PostgreSQL and WebSocket fixtures

In the approved disposable cluster, provision a loopback PostgreSQL role that can create the fixture schemas, extensions and roles used in tests. Set `FIXTURE_PG_BASE` to its DSN prefix with no trailing slash, such as `postgresql://fixture@127.0.0.1:55491`. Provide test-only credentials through the runner. Confirm that this cluster contains no non-fixture data. Run the cases sequentially.

```bash
set -euo pipefail
export NODE_ENV=production
: "${FIXTURE_PG_BASE:?Set an approved synthetic loopback DSN prefix}"
for db in dordor_phase1_test dordor_phase1_test_tfadhloon dordor_phase1_test_pay01   dordor_phase1_test_pay02 dordor_phase1_test_pay03 dordor_phase1_test_ops02   dordor_phase1_test_migration dordor_game01_legacy_test; do
  psql "$FIXTURE_PG_BASE/postgres" -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db"
done

# DorDorgames root
export FIXTURE_OUT="$(mktemp -d)"
run_pg() {
  local source="$1" database="$2" out="$FIXTURE_OUT/${1##*/}.cjs"
  corepack pnpm@9.15.9 --filter @workspace/api-server exec esbuild "$source" \
    --bundle --platform=node --format=cjs --outfile="$out"
  PHASE1_TEST_DATABASE_URL="$FIXTURE_PG_BASE/$database" \
    GAME01_TEST_DATABASE_URL="$FIXTURE_PG_BASE/$database" node --test "$out"
}
run_pg src/lib/phase1-postgres.test.ts dordor_phase1_test_pay01
run_pg src/lib/payment-recovery.integration.test.ts dordor_phase1_test_pay02
run_pg src/lib/payment-financial-events.integration.test.ts dordor_phase1_test_pay03
run_pg src/lib/payment-notices.integration.test.ts dordor_phase1_test_ops02
run_pg src/games/tfadhloon/lib/activation.test.ts dordor_phase1_test
run_pg src/games/spy/activation.test.ts dordor_phase1_test
run_pg src/games/forehead/routes/rooms.integration.test.ts dordor_phase1_test
run_pg src/games/forehead/ws/game-session.integration.test.ts dordor_phase1_test
run_pg ../../tests/phase2-postgres-migration.test.ts dordor_phase1_test_migration

# Forehead root, same disposable PostgreSQL cluster
corepack pnpm@10.15.0 --filter @workspace/api-server exec esbuild src/ws/game-session.integration.test.ts \
  --bundle --platform=node --format=cjs --outfile="$FIXTURE_OUT/forehead-ws.cjs"
GAME01_TEST_DATABASE_URL="$FIXTURE_PG_BASE/dordor_game01_legacy_test" node --test "$FIXTURE_OUT/forehead-ws.cjs"
```

A failure to initialize the disposable cluster, load fixture dependencies or complete a test is a failed or blocked gate. Preserve the exact output. Re-create any fixture database before rerunning a case that requires a clean state. The migration fixture rehearses an older bootstrap with synthetic data and checks the new grant defaults to false. Schedule a larger staging migration rehearsal separately.

## Supabase and Firebase gates

Prepare an approved fixture schema dump for the Tfadhloon Supabase project containing tables, roles, views, publication and deployed RPC definitions, with all real rows, secrets and production connection strings removed. That complete hosted schema is absent from Git. Restore it to a disposable database named `dordor_game02_test`. The fixture queries SQL grants and synthetic state. Exercise the actual browser keys and publication through the staging API as a separate gate.

```bash
S=artifacts/api-server/src/games/tfadhloon
psql "$FIXTURE_PG_BASE/postgres" -v ON_ERROR_STOP=1 -c 'CREATE DATABASE dordor_game02_test'
psql "$FIXTURE_PG_BASE/dordor_game02_test" -v ON_ERROR_STOP=1 \
  -f "$TFADHLOON_SANITIZED_SCHEMA_SQL" \
  -f "$S/supabase-room-activation.sql" \
  -f "$S/supabase-room-authorization.sql" \
  -f "$S/supabase-room-authorization.test.sql"
```

For a standalone Firebase rule check, use Firebase CLI and Java provisioned on the approved runner. Use a demo-only namespace. The direct operations below check the expected denial with a synthetic room value and no player credential. Add project-specific ancestor rules and authenticated test identities in a separate staging rules test. The actual central service-account OAuth flow needs staging verification because the production Firebase client configuration requires HTTPS and approved Firebase hosts.

```bash
runner="$(mktemp -d)"
cp artifacts/spy-game/firebase-spy-room.rules.json "$runner/spy.rules.json"
cat > "$runner/firebase.json" <<'JSON'
{"database":{"rules":"spy.rules.json"},"emulators":{"database":{"host":"127.0.0.1","port":19000},"ui":{"enabled":false}}}
JSON
cat > "$runner/assert-rules.sh" <<'SH'
set -eu
url='http://127.0.0.1:19000/spy-games/12345.json?ns=demo-dordor-phase2-default-rtdb'
for method in GET PUT; do
  if [ "$method" = PUT ]; then
    code=$(curl -sS -o /dev/null -w '%{http_code}' -X PUT -H 'Content-Type: application/json' -d '{"fixture":true}' "$url")
  else
    code=$(curl -sS -o /dev/null -w '%{http_code}' "$url")
  fi
  case "$code" in 401|403) ;; *) exit 1 ;; esac
done
SH
(cd "$runner" && firebase --project demo-dordor-phase2 --config firebase.json emulators:exec --only database 'bash assert-rules.sh')
```

## Browser and MyFatoorah gates

```bash
# DorDorgames root, approved synthetic staging only
corepack pnpm@9.15.9 --dir tests exec playwright install chromium
BASE_URL="$APPROVED_STAGING_PORTAL" corepack pnpm@9.15.9 --dir tests run test
```

Existing Playwright coverage is portal and admin oriented. Separately record staged browser evidence for two-room isolation, host and guest join/reconnect, votes, scores, phase timers, voice and foreground/background transitions in each synchronized game. Exercise Test99 unlimited hosting and separately granted synthetic Spy rooms, then revoke the grant and verify it takes effect. Record Flashgames upload and game playback using the patched locked dependencies.

Use the authorized MyFatoorah sandbox to verify signed notification deliveries, missed-event recovery, duplicates, delay, missing invoice references, incorrect signatures, and refund/dispute audit recording. Keep production recovery disabled. Obtain release approval for the policy decisions and any later switch.

## Final security release gates

Run the refresh fixture in the same approved loopback environment and Bash session as the earlier PostgreSQL suite.

```bash
psql "$FIXTURE_PG_BASE/postgres" -v ON_ERROR_STOP=1 -c 'CREATE DATABASE dordor_phase1_test_refresh'
run_pg src/lib/refresh-rotation.integration.test.ts dordor_phase1_test_refresh
node --test artifacts/api-server/src/lib/sheet-import.fixture.test.mjs tests/phase2-polling.fixture.test.mjs
```

Obtain the SheetJS artifact through the approved dependency channel and verify its published provenance and integrity. Record the resolved URL and integrity in each lockfile. Run from the root of the named repository. If artifact resolution fails, stop and keep the deployment blocked.

```bash
# DorDorgames
corepack pnpm@9.15.9 --filter @workspace/api-server add xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
# Standalone Forehead
corepack pnpm@10.15.0 --filter @workspace/api-server add xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
# Flashgames
corepack pnpm@10.15.0 --filter @workspace/api-server --filter @workspace/flash add xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
```

Repeat the frozen installs and builds above after updating the lockfiles. Check every resolved xlsx entry, exercise a representative accepted spreadsheet in each integrated and standalone administrator UI, and run the Flashgames link tests with its own locked dependency set. Verify sign-in, scope isolation, expiry and logout across all admin surfaces and confirm the 15-minute reconciliation bearer is issued separately and replaced by reauthentication. Confirm the previous master bearer is rejected. Test concurrent refresh across browser tabs, response loss, logout, and deployment compatibility with old open tabs. Before production, measure polling and payment/auth latency together in staging with slow game-provider fixtures.
