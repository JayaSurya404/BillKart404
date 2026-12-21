# Phase 7B · Merchant finance

## Run and verify

1. Start Docker Desktop. From `D:\BillKart404` run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra` and `pnpm dev`. For new sandbox checkouts follow the [dedicated webhook restart instructions](phase-07a-razorpay.md). Finance polling uses outbound HTTPS.
2. Sign in as the shop owner, open Shops → Finance and verify the shop name and Test Mode. Accountants have read access. Cashiers cannot open the report.
3. Compare gross, returns, tender balances and fees with the journal. Open Refund on an eligible test order. Enter more than the available amount and check that confirmation is disabled. Cancel to leave the payment untouched.
4. For an approved sandbox refund, choose a reason, check the Test Mode confirmation and submit once. Wait for processed and verify the amount in Razorpay Test Mode and on the receipt. Reload and check the journal for a single posting per request. Only record cash after physically returning it. Refunds do not change fulfilment or inventory.

## Contract and controls

Migration 017 posts a paired debit and credit per event in integer paise. It backfills received sales and tracks captured UPI payments. Application roles cannot mutate the journal directly. Shop membership is checked on each request. Access and refund requests are audited. Redis limits report reads and submissions separately.

- GET `/v1/shops/finance?shop_id=<uuid>&offset=0` returns all-time shop totals, review flags, 40 orders per page, latest 50 postings and up to 30 settlement batches. Gross includes local cash and sandbox captures. Tender balances deduct processed returns before gateway fees. Reported tax is included in the fee. Batch totals cover matched shop lines only.
- POST `/v1/shops/refund?shop_id=<uuid>` requires an owner, reference, request_id UUID, positive amount and observed balance in paise, method (cash or upi), reason (return, duplicate, service or cancelled) and cash_returned boolean true only for physical returns. A stale balance or conflicting request returns 409. Reuse an identical UUID and payload for retries. A queued or pending status reserves funds. Only processed amounts enter the journal.
- The worker claims up to four payments with 60-second leases. It checks payment identity, capture, amount, currency, refunded total and fees. It looks up the receipt before creating a [normal refund](https://razorpay.com/docs/api/refunds/create-normal/) with the same idempotency key. Creation is limited to the first three claims within 20 minutes. Uncertain results stay reserved for review. Compare with the provider before any intervention. Never retry with a fresh ID to clear a hold.
- The [combined settlement report](https://razorpay.com/docs/api/settlements/fetch-recon/) runs about every 15 minutes for the current and previous IST month. Pagination stops after ten pages of 100 per month and flags incomplete reads. Only matched, valid settled lines enter payout totals. Unmatched account activity is excluded. Changed amounts, holds, stale checks and transfer or reversal lines linked to a payment require review. Compare flagged rows against the original provider transaction and settlement batch. No automatic corrections or transfers. Alerts appear in the dashboard only.
- This release targets one configured sandbox shop. All-time aggregates and periodic payment checks require load testing and partitioning or incremental processing before large-scale rollout.

## Evidence and open gates

On 17 December 2026 the signed-in test shop showed four sales totalling ₹75, including ₹45 cash and two ₹15 UPI captures. Razorpay Test Mode reported ₹0.72 fees including ₹0.12 tax. A ₹5 refund left ₹10 available. The browser disabled ₹10.01. A second ₹10 refund completed the same payment. Both reached processed and payment reconciliation and the journal agreed at ₹15. The second payment remained available. Reapplying migration 017 preserves existing entries.

PostgreSQL tests cover role and shop denial, replay, balance limits, journal permissions and full and partial cash returns. One of eight concurrent stale-balance submissions succeeded on an isolated fixture. This is a concurrency check only.

The sandbox report returned no settlement lines. Positive batch matching, holds and reversal delivery remain unverified. No live money was moved. Linked accounts and outgoing transfers or reversals remain disabled pending approval. Before live use complete the merchant arrangement, bank verification and KYC, confirm fee allocation and GST treatment, and separately authorize and independently reconcile a controlled live settlement against the bank.

## Settlement checks

An authenticated ₹15 staff card order reached collected. The owner finance screen submitted one full Test Mode refund. Independent Razorpay reads matched the payment, order and refund IDs, a captured payment with a 30 paise fee, and 1500 paise refunded with status processed. PostgreSQL recorded one sale, one refund and no outstanding reconciliation issue. The November and December 2026 combined reports returned zero rows. Positive payout, hold and reversal checks remain open.

Drain finance workers and apply 033 after 032 before restarting the API. For the supported transaction types, an invalid or duplicate line or failed page prevents publication of the entire scan. The per-shop lock serializes imports. Check refund links, booked payment fees, debit and credit direction and batch timestamps before posting. Changed settled lines retain their original values and raise a review flag. Transfers and reversals remain review-only. Run tests/payment_coverage.sql with ON_ERROR_STOP for rejection and recovery checks. No new load result.

For this follow-up, suspend imports on rollback. Keep 033 and existing journal data, restore the previous API at fcb1273 with payment writes offline, then fix forward and compare affected batches against Razorpay before resuming.

## Recovery

Suspend new requests, reconcile pending IDs against Razorpay and take a protected database backup. Stop workers before reverting application code to de1383e. Keep finance data intact and disable payment writes while on the older version. Restore the updated code, run `pnpm infra`, restart the API and verify payment totals, journal uniqueness, receipt returns and outstanding holds before resuming. A code rollback cannot undo provider operations.
