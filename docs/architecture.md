# Phase 0 decisions

Use pnpm and Turbo for Next.js web and admin and a FastAPI modular monolith. Manage Python with uv. Compose is local development only. The local bootstrap database user is privileged and must never be used for tenant access. Introduce restricted runtime roles and RLS before merchant data. Add workers, shared packages, mobile and deployment infrastructure when their owning phases start.

## Accepted ordering requirements for later phases

Order source, payment method, settlement state and fulfilment state are independent. Both QR self-service and staff-assisted billing support the following paths.

| Method | Confirmation |
| --- | --- |
| Cash at counter | Customer submits an unpaid order. Staff find it by short reference, collect cash, record tender and change and explicitly confirm receipt. |
| Gateway UPI | Generate a per-order payment. Confirm only matching server-verified capture. |
| Card where enabled | Use provider-hosted checkout or an approved terminal integration. Never collect card details. |
| External UPI or card terminal without integration | Staff record an external payment with attribution. Never mark it gateway verified. |

Support customers without phones, accounts or marketing permission. Allow cashier-created bills and printed receipts. Keep unpaid references visually distinct from paid tokens. Expire abandoned orders, throttle unpaid orders and release reservations. Lock payment transitions across devices, reconcile pending gateway attempts before switching to cash, and flag late duplicate captures. Record refunds, cash drawer adjustments and staff actions. Reconcile by tender at closing. Keep invoice numbers separate from daily tokens.

## Scaling acceptance criteria

Cache public menus with tenant and version keys, invalidate on edits and revalidate totals and availability in PostgreSQL. Never shared-cache private, payment or auth responses. Introduce endpoint-specific Redis rate limits by identity, tenant, session and IP with bounded fallback before exposing public business endpoints. Avoid blocking whole shared mobile networks. Use database idempotency, transactional outbox, bounded queues, retry budgets, timeouts and connection limits. Recover WebSocket gaps via durable event cursors. Keep marketing and reporting off the payment path.

Measure hot shops, sessions, orders per second, reconnect storms, latency percentiles, queue lag, error rates and recovery under rising load beyond 10,000 users. Scale replicas and pools against measured bottlenecks. No capacity claim from local health tests.
