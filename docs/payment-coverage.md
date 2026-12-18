# Payment coverage recovery

Local only. Use the payment worktree for both bootstrap and startup until this branch is integrated. The WhatsApp worktree shares the local database and its older bootstrap does not know the expanded receipt constraint. Keep the older server stopped.

## Contract and decisions

Migration 024 extends v1 receipts for QR and assisted sales. POST /v1/shops/counter keeps reference-only lookup and cash tender in paise. For an external record send reference, external (external_upi or external_card) and expected (full amount in paise) without tender. Confirm only after checking the merchant account or terminal. Never enter card data. The authenticated owner, manager or cashier is recorded on the order and in events. A retry with the same operator, total and method returns the receipt. Mismatched state or amount gives 409, unavailable reference or membership gives 404, invalid fields give 422. Journal debits stay separate from drawer and gateway. External refunds are outside BillKart and cannot use the cash or gateway refund endpoints.

The existing /upi routes open Razorpay Test checkout for the single configured test shop. The provider controls available instruments. While pending, the legacy upi value identifies online checkout. After server verification the receipt method is upi or card. Finance rechecks the matching method, payment and order. Kitchen and closing use test_upi and test_card for captures. A duplicate capture with a different payment or method goes to review.

## Verification and limits

Run pnpm infra then pnpm verify. Run tests/payment_coverage.sql in the local billkart database with ON_ERROR_STOP enabled. It rolls back both tender types, role and shop denials, wrong amount, retry, refund denial, journal, closing, kitchen and gateway lock probes. With the API and web running, run uv run --frozen python tests/live_queue.py and node tests/cash.mjs with BILLKART_LIVE_TEST=1, then again with BILLKART_EXTERNAL_TEST=1. The browser fixture uses a disposable shop and database settlement. It does not exercise signed-in cashier clicks. The queue test includes both external methods, sixteen concurrent receipts and eight competing claims for one unit. No capacity estimate.

## Test Mode cash switch

POST /v1/shops/switch-cash takes reference, expected total and tender in paise. Only current counter operators at the configured sandbox shop may switch. Close all checkout windows first. The server requires an unexpired pending order, no local payment events and two fresh Razorpay reads showing zero attempts, an empty payments collection and the full INR balance due. Provider errors, attempted, failed, authorized, captured or ambiguous orders stay locked. Membership, amount, events, expiry and binding are checked again under the settlement lock. A switch atomically records cash, change, cashier and token. Refresh the reference after a lost response. A replay cannot issue a second token.

This does not cancel Razorpay's order. A remote attempt can race the last read. Restrict this to Test Mode. Poll switched orders for 72 hours while the worker is running and retain webhook wake-up after that. Late activity goes to gateway_review in Finance. Verify against the provider and resolve any duplicate payment manually. No automatic refund. Production needs provider-side closure or equivalent safeguards and separate authorization.

## Drawer

POST /v1/shops/billing accepts action drawer with request UUID, current IST day, revision (entry count), expected cash balance in paise, kind and amount in paise. The owner records an optional opening float first, then cash in, cash out, bank deposit or physical count. Daily expected cash combines register sales less credits, counter cash less refunds and signed drawer movements. Noncash methods are excluded. Count snapshots preserve the difference without changing sales. The next day starts independently. Entries are append-only. Correct mistakes with a compensating movement or recount. Stale revisions or totals require a fresh view.

## Local evidence · 18 December 2026 IST

The owner tested cash, external UPI and terminal card. A Chrome guest checkout with an [official Razorpay test card](https://razorpay.com/docs/payments/payments/test-card-details/) captured 1500 paise for Ginger Tea. The provider payments API returned card and captured. PostgreSQL showed a paid token, one gateway sale, no cash tender and no finance issue. The test receipt remains local. Earlier unused test orders can expire unpaid. No live charges. Card-specific refund and redelivery remain unverified.

The opt-in command `uv run --frozen python tests/sandbox_switch.py --create-test-order` creates one real unpaid Test Mode order. The local fixture rolls back. It verified a 1500 paise order with 2000 tender, 500 change, one drawer sale, role and shop denial and replay protection. The drawer test exercised retries, stale writes, overdraw rejection, deletion denial, a 5500 expected balance and 5400 count. Signed-in Chrome showed the five drawer options and previewed a 4385 paise shortage without saving. Physical cash, signed-in switch clicks and a late capture race need separate checks.

WhatsApp eligibility for the new tenders remains open. Before combining with 12A update both opt-in and send-time checks, preserving consent.

For rollback stop checkout and workers. Preserve receipts, journal and events. Restore a pre-change local snapshot in isolation or roll forward with a compatible reader. Never replay older constraints over paid card or external orders. Migration 016 skips its historical check on repeat bootstrap after 024.
