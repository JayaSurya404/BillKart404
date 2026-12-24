# Phase 8 · Realtime orders and kitchen display

From D:\BillKart404 with Docker running and Phase 2 sign-in configured, run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, `pnpm verify` and `pnpm dev`. Use http://127.0.0.1:3000/shops and select Kitchen queue. Use the same loopback host for both tabs.

## Contract and storage

Migration 007 allocates a sequential token on the first confirmed cash transition inside the receipt transaction. The shop and business day are the sequence key. The day starts at the configured India-time reset. Bootstrap reads the encrypted local shop settings once for missing reset values. Keep SHOP_KEY backed up. Existing paid records retain their original state without retroactive tokens. Token numbers are separate from references and invoices. Cash receipt and verified Razorpay Test Mode capture both trigger token allocation. A refund does not automatically cancel fulfilment.

GET /v1/shops/kitchen?shop_id={uuid} returns the active paid queue. POST takes reference and stage. Only paid → preparing → ready → collected is accepted. A stale update returns 409. Owners, managers and cashiers can run all steps. Kitchen staff can prepare and mark ready. Membership is enforced in PostgreSQL and transitions are audited. The response excludes customer details, tender and totals.

POST /v1/shops/socket?shop_id={uuid} issues a 30-second single-use ticket. The browser sends it in the first frame to ws://127.0.0.1:8000/v1/live. Sockets renew after four minutes. A transactional PostgreSQL event table drives batched Redis notifications. Clients receive only refresh signals. Current membership is checked before signalling and before each authenticated read. On reconnect and 15 seconds after a successful refresh, the board loads the authoritative active snapshot. Collected orders drop off the board. Migration 018 adds a shop-specific cursor and cumulative paid_count updated in the same transaction as each queue event. A reconnect reloads the current snapshot. The board compares the paid count against the last successful read to catch new payments even after a stage change. A full page load establishes a fresh baseline. The payment field distinguishes cash from test_upi. A pending cancellation wakes the guest without issuing a token.

POST /v1/public/menu/{code}/watch takes an attempt UUID and requires the original menu session proof for an active QR order. The web proxy supplies the HttpOnly cookie value in a header. Tickets use the same one-time protocol as staff. Redis carries opaque routing identifiers. Guest sockets receive only ping and refresh. Each update reads the protected receipt over HTTP. Guest polling runs every 15 seconds while connected and every six seconds otherwise. Both clients reconnect with jitter and capped backoff, refresh after network restoration and serialize overlapping reads.

## Verification and limits

- Run `uv run --frozen pytest -q` for access, transition, data minimization and reset boundary tests. Run `uv run --frozen python tests/live_queue.py` with the API running for an isolated PostgreSQL and Redis check. Sixteen orders through eight database connections produced tokens 1 through 16 with stable retries. This is a concurrency smoke test only.
- On 17 December 2026 the signed-in test shop showed Live and two verified sandbox UPI tickets. The sound control switched on. Check actual audio with a new test order. Use two local tabs for the kitchen and guest menu, then compare the paid token and each stage through collection.
- Run `node tests/cash.mjs` for expiry and stock release. In PowerShell set `$env:BILLKART_LIVE_TEST="1"` and rerun `node tests/cash.mjs` for a disposable paid fixture. Clear it with `Remove-Item Env:BILLKART_LIVE_TEST`. Two Chrome tabs reached collection with one using polling only. The test took the browser context offline during the ready transition and checked recovery and stock consumption.
- The queue integration test forced a connection failure for one publisher. Its transaction left the events pending and the running worker published the guest refresh. A full Redis outage can still block rate-limited HTTP reads until recovery. The active snapshot is unpaginated. Local tests do not establish physical Wi-Fi recovery, speaker delivery or production capacity. The local origin is restricted to loopback.
- For rollback pause new orders, back up the database and stop all workers. Restore application version a035d94 and retain queue events, clock and triggers. Older guest clients poll. Reapply the current bootstrap with `pnpm infra` before restoring realtime clients and confirm that pending signals drain and active counts agree.

## Reconnect and audio follow-up

The board disables stage changes after a failed read, an offline event or a stage request until an authorized snapshot arrives. A read started before disconnection or completion of a stage request cannot re-enable controls. A second refresh within ten seconds preserves the paid-order notice. The sound control checks the browser audio context and warns when playback is interrupted. Re-enable sound by tapping the button. No API or schema changes.

With the local API and web app running, run these checks from the worktree root.

- `uv run --frozen python tests/live_queue.py` connected two kitchen sockets to an isolated shop, disconnected one and committed 16 cash orders. The remaining socket received a refresh. A fresh ticket and board read recovered the exact 16 tokens and paid count. A failed Redis publish recovered through the worker.
- `uv run --frozen python tests/staff_live.py` confirmed revocation closed idle and pre-issued connections.
- `node tests/kitchen.mjs` exercised sound controls, offline status and renewed access denial in signed-out Chrome. The guest browser check above also passed.

On 21 December 2026, the Android API 36 development app opened the signed-in Madurai kitchen in Chrome. Removing the USB routes for ports 3000 and 8000 left existing connections usable briefly. After a failed refresh the phone displayed Awaiting sync and disabled both active tickets. A separate desktop counter recorded one ₹15 mock cash sale while the phone was disconnected. Restoring both routes brought the board back to Live automatically with one new paid order, the matching token and all three controls enabled. After restarting local services the following day, PostgreSQL retained the paid ticket and exactly one sale. The temporary mock menu closing time was restored to 21:00.

On 22 December the same ticket advanced through preparing, ready and collected on the Android kitchen screen. The audit log contained one entry per transition and the journal retained one sale. A refresh returned HTTP 503 after the ready write. The board disabled stale controls and recovered automatically before collection. The other two tickets remained active. Further reads after the rebuild also returned intermittent 503s followed by successful automatic polls. A separate Supabase health check took 8.49 seconds, then 1.43 seconds. The cause of the failed requests was not isolated. Repeat the signed-in checks on a stable connection before pilot use.

The owner could not hear the original activation beep. The revised alert uses an 880 Hz note with a sustained half-second before fading. Enable Sound and tap Test sound to repeat the same tone without a new order. The owner confirmed the updated test tone was audible on the Android phone. No new paid order was placed to trigger the revised tone automatically.

The phone used USB forwarding. Wi-Fi outage recovery, automatic paid-order audio, device audio interruptions and production load remain open. For a manual check, enable sound on the merchant screen and use a separate device for an authorized test order. Disconnect the kitchen device, verify stage buttons lock, then confirm payment on a connected counter. Reconnect the kitchen device and compare the token with the receipt. Check for a single audible alert, then advance the order through collection. For rollback restore the kitchen page from 6c39730 and rebuild the web app. Keep all orders and queue events.

## Queue recovery

The first authenticated snapshot starts the socket. The first frame triggers a second snapshot to cover changes during connection. A missed heartbeat starts reconnection without waiting for the old socket to close. Redis subscription acknowledgements wake existing rooms after a listener restart. Merchant access is still checked before signalling.

Stage changes are never automatically resubmitted. The board locks stale controls and retries transient read failures after 1, 2, 4 and 8 seconds with up to half a second of jitter, then every 15 seconds. HTTP 429 delays automatic reads for a minute. HTTP 401 or 403 clears the queue and closes the subscription.

Local checks covered an API 503 with missing identity configuration, a signed-out Chrome connection reset, offline recovery, Redis resubscription, recovery of 16 missed payments and denial of revoked sockets and tickets. The original signed-in Android 503 remains unattributed. If it recurs, compare timestamps with the kitchen proxy and API warnings for configuration, rate limiter, transport or upstream errors. Exclude headers and customer data from reports.

With Docker Desktop running and the existing development environment, run these commands from the worktree in PowerShell.

```powershell
docker compose up -d --wait postgres redis
pnpm install --frozen-lockfile
uv sync --locked
$env:WA_SEND_ENABLED='false'
pnpm verify
$env:LOCAL_SPONSORS='false'
$env:WA_OFFER_VERIFICATION='false'
uv run --frozen uvicorn main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --no-access-log
```

In a second terminal run `pnpm --dir apps/web exec next start -H 127.0.0.1 -p 3000`. In a third run `node tests/kitchen.mjs`, `node tests/operations_pages.mjs`, `node tests/cash.mjs` and `uv run --frozen python tests/live_queue.py`.

Open http://127.0.0.1:3000/shops and select Kitchen in two tabs. Go offline in one, check that controls lock, reconnect and compare both queues. Advance a disposable ticket once and compare stages. For rollback rebuild the web app and restart the API from f7949d2. No migration is needed.
