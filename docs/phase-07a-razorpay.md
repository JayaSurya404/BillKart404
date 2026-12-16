# Phase 7A · Razorpay UPI test integration

Local branch `codex/phase-07a-razorpay`. Migration 016. Razorpay Test Mode verified on 17 December 2026 for one local test shop. Live payments are disabled.

## Test setup

1. In the [Razorpay Dashboard](https://dashboard.razorpay.com/) complete any required registration privately. Select Test Mode. Under Account & Settings → Website and app settings → API Keys, use the existing test pair or generate a test key if needed. Avoid rotating shared credentials. See [API keys](https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/).
2. In the ignored `apps/api/.env` set RAZORPAY_SHOP_ID to one authorized test shop UUID, RAZORPAY_KEY_ID to its test key ID, RAZORPAY_KEY_SECRET to the matching secret and RAZORPAY_WEBHOOK_SECRET to a separate random secret. Keep secrets out of chat, Git and client configuration. Live key IDs fail closed. Only the public key ID goes to [Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/).
3. With Docker running, from D:\BillKart404 run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, then `pnpm dev`. Restart the API after editing settings. Confirm /health/ready on port 8000 and upi=true in the authorized menu response on port 3000. This checks configuration only.
4. Use a separately approved HTTPS endpoint forwarding only POST /v1/gateway/webhook to the same path on 127.0.0.1 port 8000. Preserve raw bytes and signature and event ID headers. Disable payload logging. Keep all other routes private. In Test Mode under Account & Settings → Webhooks add the HTTPS URL, the same webhook secret and payment.authorized, payment.captured, payment.failed and order.paid. See [webhook settings](https://razorpay.com/docs/payments/dashboard/account-settings/webhooks/) and [validation](https://razorpay.com/docs/webhooks/validate-test/).
5. With approval for sandbox transactions, use an open test shop and amount of at least ₹1. Place an unpaid order and select Pay by UPI · Razorpay test. Repeat from New counter bill. Check the test dashboard amount and capture, the receipt and one kitchen token. Exercise dismissal, failed payment, closing and reopening the same browser, duplicate event delivery and expiry. Record redacted outcomes separately from live evidence.

## Local HTTPS listener

Use three PowerShell terminals at D:\BillKart404 after a reboot. Start Docker Desktop first. Keep the three processes running during sandbox testing.

1. Run `pnpm infra` then `pnpm dev`.
2. Run `uv run --frozen uvicorn webhook_ingress:app --app-dir apps/api --host 127.0.0.1 --port 8017 --no-access-log --limit-concurrency 16 --no-proxy-headers`.
3. Run `.\.codex\gateway\ngrok.exe http http://127.0.0.1:8017 --inspect=false` on this workstation. The updated local agent is outside Git. Other machines need their own authenticated agent and approved test webhook URL. Compare the forwarding URL with the Test Mode dashboard entry before testing. If they differ, update only the BillKart sandbox webhook.
4. The tunnel must point only to the dedicated listener on 8017. It accepts POST /v1/gateway/webhook, limits payloads to 256 KiB and forwards raw bytes plus signature and event ID headers to one fixed local endpoint. Check that /health/ready is inaccessible externally and a bad signature returns 400. Keep request inspection and body logging disabled.
5. Shut down the tunnel after the test window. Pause the sandbox webhook in the dashboard during extended downtime. For a changed endpoint, verify URL ownership before re-enabling.

## Contract and transaction boundaries

- POST /v1/public/menu/{code}/upi takes reference and attempt plus the existing session proof. POST /v1/shops/upi?shop_id=… takes reference and requires the authenticated creator of a staff bill. Both switch a pending order under a shop lock. No client amount is accepted. The original reservation clock continues. Cash collection and cash cancellation are locked for UPI orders.
- Commit the unique receipt before POSTing the INR order in paise. Only the first caller may create it. A retry can reopen the same bound order. Ambiguous creation enters review instead of repeating a charge attempt. Check the dashboard by receipt before any manual resolution.
- POST /v1/gateway/confirm checks the HMAC over the stored order ID and payment ID. The webhook verifies HMAC on at most 256 KiB of raw bytes and stores event and body digests. Both wake reconciliation. No event body or payer details are stored. Dismissing Checkout leaves verification active.
- The restricted gateway worker checks [payments for the order](https://razorpay.com/docs/api/orders/fetch-payments/). One matching unrefunded captured UPI payment in INR for the exact amount can settle before expiry. The existing stock, queue and token triggers run in this transaction. Late, multiple or mismatched captures require review. Receipts expose the original shop reference, test status, amount and token through existing authorized lookups. Cash tender fields stay empty.
- Four jobs per batch, four-second provider timeout, 20-second lease, up to 91 scheduled checks, with additional signed event wakeups. Creation limits per minute are 10 per visitor or staff identity and 120 per IP and shop. The local proxy can share an IP. No production capacity claim. Do not switch merchant keys or shop while attempts are outstanding.

## Evidence and rollback

Local checks covered the disabled checkout, invalid signature rejection, RFC 4231 HMAC bytes, restricted database privileges, tenant and session denial, repeated initiation, blocked cash and absent pending tokens. Chrome verified the disabled option and no checkout script on an unconfigured shop. Regression covered three cart widths, cash expiry, 16 concurrent tokens, last stock and offer races. No simulated Razorpay replies were used.

### Sandbox evidence · 17 December 2026 IST

- Authenticated Test Mode order listing returned 200. Created one webhook subscription, read it back active with all four requested events and confirmed signed delivery over HTTPS. The public listener returned 400 for an invalid signature and 404 for the private readiness route.
- Two guest orders for Ginger Tea at ₹15 each were placed against the authorized local test shop. Temporarily opened the test menu for submission and restored 06:30–23:30 after each order. No changes to the saved merchant profile. Desktop Checkout displayed QR. Chrome with an iPhone mobile web profile offered the UPI ID field. Used the [official Razorpay test IDs](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) in that field. No real banking app or live payment was used.
- First order reopened against the same provider order. A failed UPI attempt recorded a signed event and no token. A successful retry reached captured status. Closing Chrome during confirmation and reopening with the same session recovered the verified receipt and one token. Replaying the four persisted event digest pairs inside a rollback transaction left the event count unchanged and did not requeue or mint a token. This tested database deduplication, not a separate provider-initiated redelivery.
- Second order reached captured status with a valid Checkout signature callback (HTTP 202). Browser receipt showed Test UPI verified. Across both orders PostgreSQL recorded two distinct payments, two distinct daily tokens, two dispatched paid queue events and 3000 paise in sandbox totals. Cash fields remained empty. These test orders are retained locally.
- Signed-in staff initiation was covered at the database permission boundary only. A staff Checkout run, physical device flow, real late capture and provider-initiated duplicate redelivery remain unverified.

### Live status

No live charges or deployment. Refunds, reconciliation dashboard and settlement remain Phase 7B work.

To roll back, suspend checkout and counter writes. Reconcile outstanding attempts and review flags against the test dashboard, retain encrypted backups and disable webhook delivery before retiring the worker. Keep migration 016 and its records. Older counter functions can misclassify UPI, so keep order routes offline on 43837d8 until a forward fix passes isolation and payment checks.
