# Phase 12A · WhatsApp order updates

## Decision 022

One central BillKart WhatsApp Business Account (WABA), one configured test shop and one explicitly authorised Indian destination. Transactional messages are an operational feature. They do not unlock customer data, use campaign credits or grant promotional permission. No campaign, contact import or arbitrary outbound message API.

An original QR receipt browser requests a ten-minute, single-use code after confirmed cash, a staff-recorded external card or UPI payment, or a captured gateway card or UPI payment. The guest must send it to the central sender from the approved WhatsApp account. No phone typed at checkout or saved for CRM is treated as evidence of ownership. The signed inbound code authorises only this order. Browser withdrawal stops this order. STOP, STOP ALL, UNSUBSCRIBE, நிறுத்து and நிறுத்தவும் stop pending updates for this sender and number. A new challenge issued and confirmed after STOP is required for another order. Already submitted messages cannot be recalled.

PostgreSQL records one job per shop, receipt and purpose. No provider call, queue trigger or messaging write is required for a payment. The restricted worker polls paid receipt and kitchen state, verifies consent and sender at dispatch, suppresses refunds/cancellations and sends pickup only while ready. Recipient data is AES-GCM encrypted with a separate derived key and shop/sender binding. Keyed phone fingerprints support suppression. A cleanup pass every five minutes clears encrypted destinations after the 24-hour order window. Order messaging records expire 30 days later. Suppression fingerprints remain for opt-out enforcement. Review retention and translated consent wording before launch.

## Local configuration

1. Open [Meta App Dashboard](https://developers.facebook.com/apps/) with the authorised business account. Select or create the BillKart app with the WhatsApp use case and correct business portfolio. Use the [Cloud API setup guide](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started). Select the test WABA and sender under WhatsApp → API Setup. Do not send the example message.
2. In the ignored file `apps/api/.env`, fill WA_WABA_ID, WA_PHONE_ID, WA_SENDER (international digits only), WA_ACCESS_TOKEN and WA_APP_SECRET from the app settings. Use only the selected WABA with messaging and management permissions. Keep WA_VERIFY_TOKEN private and distinct from the app secret. The test shop ID is already set. Keep WA_SEND_ENABLED=false. Do not paste tokens or phone numbers into chat.
3. In WhatsApp Manager → Message templates submit the following English (US) Utility templates with positional parameters, a body only, and example values using non-personal shop, order, token and amount data. Submission and review are external actions. Template names are server settings. Change the versioned contracts with the approved text together. The worker checks the linked number and exact approved bodies every three minutes, with a five-minute maximum verification window.

| Server setting | Template name | Body |
| --- | --- | --- |
| WA_RECEIPT_TEMPLATE | billkart_paid_v1 | Payment received at {{1}}. Receipt {{2}}, token {{3}}, total INR {{4}}. Reply STOP to stop order updates. |
| WA_READY_TEMPLATE | billkart_ready_v1 | Your order at {{1}} is ready. Show token {{2}} at pickup. Reply STOP to stop order updates. |

4. With Docker Desktop running, start from the active checkout root using `pnpm infra` then `pnpm dev`. For the approved test window, run `uv run --frozen python scripts/sandbox_hook.py --whatsapp` in a second terminal. This local helper reuses the existing Razorpay Test Mode ngrok domain and signed gateway route. It requires that gateway configuration. The 30-minute listener adds only the WhatsApp challenge and signed webhook routes. Do not tunnel the API port directly. Disable URL and payload logging. In Meta → WhatsApp → Configuration set the displayed HTTPS callback, use WA_VERIFY_TOKEN locally, subscribe to messages and ensure the app is subscribed to the selected WABA.
5. Obtain explicit approval for the recipient, receipt and pickup test sends. Configure the approved test number in Meta and WA_TEST_RECIPIENT (91 followed by ten digits) privately. Only then enable WA_SEND_ENABLED and restart the API. Check Shops → WhatsApp for verified templates. After testing disable sends, restart and stop the test listener. No live deployment.

## API v1 and operations

- POST /v1/whatsapp/order via the same-origin /public-menu/whatsapp route takes code and attempt UUIDs and action status, request or stop. Request requires consent order-updates-v1. Original session proof is derived server-side. No customer address is returned. Redis limits per session, order and configured shop are 20, 10 and 600 requests per minute.
- POST /v1/shops/whatsapp?shop_id=UUID returns sender readiness, template checks and up to 30 recent job statuses to the audited shop owner. No phone numbers or tokens.
- GET /v1/whatsapp/webhook verifies the subscription challenge. POST verifies the raw body HMAC using the app secret, bounds input at 256 KiB and filters by WABA and phone ID. Only recognised messages and statuses are processed.
- [Meta Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages) v26.0 sends approved templates. Accepted is distinct from sent, delivered and read. Store provider IDs and correlate status callbacks with opaque job IDs. Connection failures and immediate HTTP 429 responses retry at most four total attempts. Ambiguous responses and abandoned claims become unknown. Investigate using provider evidence before a retry. No blind replay. The local worker is sequential, with a three-connection messaging pool. No WhatsApp capacity claim.
- Rollback by disabling sending and restarting. Keep the inbound STOP handler available for outstanding orders. Preserve migration 022, deduplication and suppression history. Do not downgrade to a release that ignores consent while outbound traffic is enabled.

## Verification evidence

Local checks include frozen installs, pnpm verify, receipt and kitchen browser regression with sending unavailable, and `Get-Content tests/whatsapp.sql -Raw | docker compose exec -T postgres psql -X -U billkart -d billkart`. The rollback test checks unpaid rejection, proof mismatch, tenant and sender isolation, stale codes, duplicate consent, retry delay, ready eligibility, withdrawal, STOP and owner scope. The existing queue regression exercises eight concurrent claims and 16 sequential tokens.

Sandbox only. Graph API confirmed the BillKart app, app-secret proof, test messaging account and verified test sender. Meta accepted the callback challenge. A separate read confirmed the active messages subscription and BillKart app association on the test account. The local relay returned 403 for an incorrect challenge token and an unsigned POST. The workstation resolver failed for the tunnel domain. A public HTTPS probe using a DNS-resolved address with hostname verification returned 403 for unsigned traffic and 404 for private routes. The temporary relay must be restarted for each test window. The subscription alone does not keep it online.

WhatsApp Manager now shows billkart_paid_v1 and billkart_ready_v1 as Active – Quality pending, Utility, English (US), with the expected bodies on the Test Messaging Account. This supersedes the earlier pickup rejection and appeal. The rejected alternate drafts are unused. The previous access token expired (190/463). Require a fresh API check of both exact contracts before enabling sends.

Local integration passed the database checks for all five paid methods, wrong tenant and session denial, single-use consent, suppression, retry and job handling. The cash and external card browser flows retained receipt access with WhatsApp unavailable. The local API rejected invalid challenges and unsigned requests with 403, oversized requests with 413 and anonymous activity reads with 401.

### Completed sandbox run

The Graph API verified the sender, both approved Utility template bodies, the subscribed app and its messages callback. The approved tester opted in from WhatsApp for a local INR 25 mock cash order. A temporary QR encoded the original guest session's single-use link. The production UI flow uses the WhatsApp link directly. Earlier expired sessions did not authorize a send.

The receipt reached read status before the merchant moved the order through Preparing to Ready. The pickup message also reached read status. The database retained two distinct provider IDs and one dispatch attempt per purpose. Reapplying both recorded read outcomes inside a rolled-back transaction left the rows unchanged. This checked database idempotency without requesting a provider redelivery.

After a workstation outage, the restricted relay was restarted with outbound sending disabled. The verified test recipient's STOP was recorded against the configured sender. The consent was revoked, encrypted destination and challenge cleared, and no jobs remained pending. The keyed suppression record remains. The SQL regression separately verifies suppression before dispatch and rejects stale consent. A 30-minute local relay cannot guarantee continuous opt-out processing. Keep production sending disabled until a continuously available webhook and production configuration are verified.

The test relay was stopped after verification. No live payment or production deployment occurred.
