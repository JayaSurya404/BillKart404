# Phase 8 · Live kitchen and cash tokens

From D:\BillKart404 with Docker running and Phase 2 sign-in configured, run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra`, `pnpm verify` and `pnpm dev`. Use http://127.0.0.1:3000/shops and select Kitchen queue. Use the same loopback host for both tabs.

## Contract and storage

Migration 007 allocates a sequential token on the first confirmed cash transition inside the receipt transaction. The shop and business day are the sequence key. The day starts at the configured India-time reset. Bootstrap reads the encrypted local shop settings once for missing reset values. Keep SHOP_KEY backed up. Existing paid records retain their original state without retroactive tokens. Token numbers are separate from references and invoices. Only confirmed cash is integrated.

GET /v1/shops/kitchen?shop_id={uuid} returns the active paid queue. POST takes reference and stage. Only paid → preparing → ready → collected is accepted. A stale update returns 409. Owners, managers and cashiers can run all steps. Kitchen staff can prepare and mark ready. Membership is enforced in PostgreSQL and transitions are audited. The response excludes customer details, tender and totals.

POST /v1/shops/socket?shop_id={uuid} issues a 30-second single-use ticket. The browser sends it in the first frame to ws://127.0.0.1:8000/v1/live. Sockets renew after four minutes. A transactional PostgreSQL event table drives batched Redis notifications. Clients receive only refresh signals. Current membership is checked before signalling and before each authenticated read. On reconnect and every 15 seconds, the board loads the authoritative active snapshot. Collected orders drop off the board. Guests refresh their receipt through the existing attempt endpoint every six seconds until completion.

## Verification and limits

- Run `uv run --frozen pytest -q` for access, transition, data minimization and reset boundary tests. Run `uv run --frozen python tests/live_queue.py` with the API running for an isolated PostgreSQL and Redis check. Sixteen orders through eight database connections produced tokens 1 through 16 with stable retries. This is a concurrency smoke test only.
- Chrome connected as the signed-in owner and reconnected after reload. Existing guest cart and cash tests passed. To check sound, enable it in the kitchen, then submit a new local cash order during open hours and confirm tender at the counter. Verify the same token on both screens. Advance each stage and check guest updates.
- A disconnected socket falls back to polling. A full Redis outage also blocks existing identity and guest rate limit checks, so reads can fail until recovery. Committed tickets and unsent events remain in PostgreSQL. The active snapshot is unpaginated. Multi-device network failure, audio delivery, gateway capture and production load remain unverified.
- Before rollback pause new orders, finish active tickets and back up the database and key. Stop the services and disable the queue_transition trigger before running Phase 7 (3bd6dd0) to avoid processing payments without initialized reset preferences. Retain event and sequence data. Reapply migration 007 via Phase 8 bootstrap before resuming this version.
