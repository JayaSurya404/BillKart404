# Phase 13 platform operations

Run pnpm infra followed by pnpm dev. Use the protected admin page on 127.0.0.1 port 3001 or /operations on the web app. The dashboard reuses plan management and campaign review. No provider overrides, charges or external support messages.

POST /v1/shops/operations requires a verified session with aal2 and a current administrator row. The database rechecks both and records successful reads, exports and changes in plan_audit. List accepts search (shop name substring or exact UUID) and offset. Each page has up to 20 shops. Counts are platform-wide. Active subscriptions use access_phase, excluding trial and grace. Health reflects the latest successful request through the API, Redis limiter and PostgreSQL. Refresh to recheck. Limit is 45 calls per minute per actor. No load or uptime claim.

Mutations require shop and revision. Approve, suspend, open/close support and investigate/clear finance use optimistic concurrency. A stale revision returns 409. Support and finance track one open review each per shop. Book, payout, gateway and refund flags count records independently and may overlap. Closing review leaves financial evidence intact. The last five CRM actions show actor IDs and timestamps without customer details. Export requires an additional report_access grant, defaults off and returns only platform counts for CSV.

Approval records internal review independently of provider verification. Existing trading rules apply for unreviewed shops. Suspension blocks new order, sale bill and campaign inserts, stops queued campaigns and releases holds. Menus, historical access, existing order handling and credit notes remain available. Reinstatement never restarts campaigns. No change to billing contracts.

Run tests/operations.sql via psql as in CI. It uses rollback-only fixtures for MFA and role denial, stale updates, aggregate reconciliation, suspension, reopening, audit and export permissions. Run node tests/operations.mjs for signed-out mobile and origin rejection. Confirm signed-in navigation, authenticator recovery and administrator grants separately.

Rollback by reverting application code first. Preserve migration 028 guards and review records so suspended shops stay blocked. Retire guards only after a reviewed migration transfers those restrictions. Retain audit history.
