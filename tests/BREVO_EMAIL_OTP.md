# Brevo registration email verification

The feature is off unless `EMAIL_OTP_ENABLED=true` is explicitly set. With the flag off, the existing signup flow remains available. With it on, the API requires OTP verification for all new host-account registrations. Existing login does not check the new verification column. Configure every API replica with the same values before enabling the feature.

| Server setting | Value |
| --- | --- |
| `EMAIL_OTP_ENABLED` | Unset or `false` by default. Set `true` only after staged verification and approval. |
| `BREVO_API_KEY` | Server-only transactional email credential. |
| `BREVO_SENDER_EMAIL` | Verified Brevo sender address. |
| `BREVO_SENDER_NAME` | Sender display name, for example Dordor Games. |
| `EMAIL_OTP_SECRET` | Independent shared secret with at least 32 bytes. Generate using a cryptographically secure random source. Rotating it invalidates outstanding challenges. |
| `EMAIL_OTP_DAILY_BUDGET` | Optional integer from 1 to 250. Defaults to 250 attempts per UTC day, including ambiguous failures. |

The central API already runs `ensureDatabaseSchema()` on startup. The additive statements in `lib/db/src/index.ts` add `public.hosts.email_verified_at`, `public.registration_email_challenges`, its cleanup index, and `public.registration_email_budget`. No backfill is required. Reuse the existing PostgreSQL `public.auth_rate_limits` table. Review the established proxy IP configuration in staging so per-IP limits correspond to clients. The socket-peer counter remains a second limit.

With OTP on, POST `/api/auth/signup` accepts the existing payload plus optional `language` (`en` or `ar`) and returns HTTP 202 with `challenge` and `resendAfter`. POST `/api/auth/signup/verify-otp` accepts `challenge` and `code`. Successful verification returns HTTP 201 and session cookies. POST `/api/auth/signup/resend-otp` and POST `/api/auth/signup/cancel-otp` accept `challenge` in the JSON body. Resend rotates the code without resetting the attempt limit. Five failed attempts require a new registration attempt. Expired codes cannot be used, and pending registration records are swept after their 30-minute retention deadline. Keep the challenge out of URLs, storage and logs.

## Verification

```sh
node --test artifacts/api-server/src/lib/email-otp.fixture.test.mjs artifacts/api-server/src/lib/host-login-alias.test.mjs artifacts/api-server/src/lib/permanent-test-access.test.mjs
```

On the approved Linux runner, use a new disposable loopback database named `dordor_phase1_test_email_otp`. Run with the existing approved runner's provisioned dependencies. The PostgreSQL test mocks Brevo and rejects database targets outside the named loopback fixture.

```sh
psql "$FIXTURE_PG_BASE/postgres" -v ON_ERROR_STOP=1 -c 'CREATE DATABASE dordor_phase1_test_email_otp'
corepack pnpm@9.15.9 --filter @workspace/api-server exec esbuild src/lib/email-otp-postgres.integration.test.ts --bundle --platform=node --format=cjs --outfile="$FIXTURE_OUT/email-otp-postgres.cjs"
EMAIL_OTP_TEST_DATABASE_URL="$FIXTURE_PG_BASE/dordor_phase1_test_email_otp" node --test "$FIXTURE_OUT/email-otp-postgres.cjs"
```

Verify English and Arabic signup in a staged browser, plus existing login, resend, change email, and an interrupted provider response. Use an expressly authorized mailbox and verified sender for any real delivery smoke test. Roll back enablement with `EMAIL_OTP_ENABLED=false` on all replicas and retain additive schema and any legitimately verified accounts.
