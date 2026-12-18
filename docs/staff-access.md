# Staff access removal

## Decision 023

Only a shop owner may list non-owner memberships, cancel an unused invitation or remove an active staff member. The staff reference is the first eight characters of a random grant ID. Match it with the staff member’s **Your shops** entry if the masked email hints look similar. Older grants have a reference but no email hint. The full grant ID selects one membership instance. Removal from one shop leaves the account and other memberships intact. A later rejoin gets a new grant ID.

Migration 023 records a cutoff by shop and user. Joining and removal use the same transaction lock for that pair. Invitations issued before removal cannot restore that user’s access, even if a second unused invitation still appears in the list. Cancel any remaining unused codes separately. The existing invitation digest does not expose the recipient, so the list cannot reliably match those codes to a user. Shop events record owner, shop, time, action and affected grant reference for removal or cancellation. They do not record codes or email addresses.

## API and operational limits

The same-origin merchant proxy forwards POST /merchant?action=staff to POST /v1/shops/staff. Send the shop UUID as id with action list, or add the full access UUID with action cancel or revoke. Success returns the current roster. An absent session returns 401. Invalid ownership, wrong grant type, stale references and cross-shop targets return 403. Responses bypass shared caches. The existing identity throttle applies. The roster currently loads one shop at a time without pagination.

PostgreSQL checks membership on subsequent protected requests. An existing login remains valid for other shops. Previously displayed content can remain on screen until refresh. Kitchen sockets check membership before each update and at idle heartbeats around 15 seconds apart. The kitchen view also polls for permission changes. Removing access cannot recall an already printed receipt or a completed transaction.

## Local verification

From this branch run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, then `pnpm verify`. Run `pnpm dev` and in a second terminal run `uv run --frozen python tests/staff_live.py`. The socket test creates and removes an isolated shop. It tests the real local database, Redis tickets and live API. It does not use a real staff login.

The local suite passed 60 API tests. Rollback tests cover owner protection, cross-shop denial, staff self-removal denial, cancellation, stale invite reuse, rejoining and stale removal. The live test saw closure code 1008 on both an idle connection and a ticket issued before removal, with one audit event. Chrome denied signed-out list, cancel and revoke requests and redirected signed-out visitors to login. Cash, offline recovery and subscription browser regressions passed.

1. In Shops select a test shop you own. Under Staff access create a code for a second verified account you control. Cancel the invitation in Manage access. Joining with that code must fail.
2. Issue a new kitchen invitation. Join in a separate browser profile and open the kitchen. Refresh staff in the owner window. Compare the reference, dismiss the removal confirmation once, then confirm it.
3. Check the kitchen loses access after its next refresh. Reload Shops in the staff profile. Other shops should remain available. Only a fresh invite should restore this shop.

## Rollback

Pause invitations, joining and staff changes before changing branches. Keep migration 023, its cutoff table and audit rows. Do not bootstrap an older branch against the same database while access management is in use. Migration 002 alone reinstalls the older join function. Reapply the full migration sequence through 023 and rerun the stale-code test before enabling joins. Restore staff access only with a fresh owner invitation.
