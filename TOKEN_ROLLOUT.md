# Token pricing candidate

Keep TOKEN_PACKS_ENABLED (API) and VITE_TOKEN_PACKS_ENABLED (web build) off on production until staging passes. The review HTML is a simulation. Tfadhloon and Charades each grant ten questions or words respectively. No balance conversion is performed.

## Scope

* 2/5/10 KWD buy 5/15/35 tokens. Known historical orders still fulfill minutes. Wallet credits use the verified order and commit with the paid status.
* Existing sessions and minutes take precedence. The host approves the first debit and each subsequent block. Each game keeps unused plays across rooms. Guests do not pay.
* One token buys two word deals, four characters or two Spy rounds. Individual word regeneration currently counts as a new word. Character play is metered per character. Confirm this interpretation with the client before release.
* Word rooms use single-use tickets issued to the authenticated account. Token Spy rooms use PostgreSQL for atomic round updates and five-digit strings starting with zero. Existing Firebase rooms retain their 10000–99999 codes. Idle token Spy rooms are removed after 24 hours on new room creation.
* Tfadhloon charges on new questions only. A retry of the same interrupted transition reuses its permit. Charades charges on first word and each new word. Existing minutes remain usable.

## Staging gates

1. Use a disposable staging database with the existing public hosts and payments migrations and forehead.rooms. Apply in order from the repository root with psql -v ON_ERROR_STOP=1 -d "$STAGING_DATABASE_URL" -f followed by each path below.
   - artifacts/api-server/supabase/migrations/0003_token_wallet.sql
   - artifacts/api-server/supabase/migrations/0004_word_token_rooms.sql
   - artifacts/api-server/supabase/migrations/0005_spy_token_rooms.sql
   - artifacts/api-server/supabase/migrations/0006_tfadhloon_token_rooms.sql
2. Run node artifacts/api-server/src/lib/token-model.fixture.mjs with Node 24. The token-wallet.fixture.sql test requires synthetic fixture tables (hosts with only id and permanent_test_access mandatory, payments from 0002 and a test forehead.rooms with id, code, mode and status). Never run it against customer data.
3. Use a clean locked workspace installation and normal builds. Coordinate the central API, standalone Forehead 0c40f575b233d547f39c9c405594fea2f464d695 and standalone Spy. Run node scripts/sync-spy-tokens.mjs PATH_TO_SPY_CHECKOUT on the standalone Spy checkout and review the resulting changes. Deploy clients before opening token sales. Verify API origins, cookies, WebSocket URLs and CORS for the staging hosts.
4. Enable both flags in staging only. Test all three offers with controlled payment callbacks, then authorized sandbox checkout. Check repeated and delayed callbacks, concurrent browser tabs, expired logins, rollback, Test99, guests, transfer of character controller, disconnect and reconnect, and actual room code joins including leading zeroes. Check that a failed start never charges and the last paid block remains playable at zero wallet balance. Confirm legacy minutes, old rooms and both languages on mobile.
5. Do not release until these checks pass. To stop sales revert the web build flag and disable the API flag in coordination. That also stops token room access. Drain active games before switching, keep the wallet tables and fulfillment logic for outstanding invoices and restore access to unspent tokens. Never roll back to a minutes-only fulfillment build with outstanding token orders.
