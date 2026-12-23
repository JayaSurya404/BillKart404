# Phase 13 platform operations

Run pnpm infra followed by pnpm dev. Use the protected admin page on 127.0.0.1 port 3001 or /operations on the web app. The dashboard reuses plan management and campaign review. No provider overrides, charges or external support messages.

POST /v1/shops/operations requires a verified session with aal2 and a current administrator row. The database rechecks both and records successful reads, exports and changes in plan_audit. List accepts search (shop name substring or exact UUID) and offset. Each page has up to 20 shops. Counts are platform-wide. Active subscriptions use access_phase, excluding trial and grace. Health reflects the latest successful request through the API, Redis limiter and PostgreSQL. Refresh to recheck. Limit is 45 calls per minute per actor. No load or uptime claim.

Mutations require shop and revision. Approve, suspend, open/close support and investigate/clear finance use optimistic concurrency. A stale revision returns 409. Support and finance track one open review each per shop. Book, payout, gateway and refund flags count records independently and may overlap. Closing review leaves financial evidence intact. The last five CRM actions show actor IDs and timestamps without customer details. Export requires an additional report_access grant, defaults off and returns only platform counts for CSV.

Approval records internal review independently of provider verification. Existing trading rules apply for unreviewed shops. Suspension blocks new order, sale bill and campaign inserts, stops queued campaigns and releases holds. Menus, historical access, existing order handling and credit notes remain available. Reinstatement never restarts campaigns. No change to billing contracts.

Run tests/operations.sql via psql as in CI. It uses rollback-only fixtures for MFA and role denial, stale updates, aggregate reconciliation, suspension, reopening, audit and export permissions. Run node tests/operations.mjs for signed-out mobile and origin rejection. Confirm signed-in navigation, authenticator recovery and administrator grants separately.

Rollback by reverting application code first. Preserve migration 028 guards and review records so suspended shops stay blocked. Retire guards only after a reviewed migration transfers those restrictions. Retain audit history.

## Directory and audit history

Apply migration 038 after 037 and use the matching API and web build. The v1 operations endpoint accepts an optional queue of all, unreviewed, approved, suspended, support, finance or subscriptions. It applies before the 20-shop page limit and combines with name or ID search. The filter lasts only for that transaction. Platform counts and the separately granted count-only CSV remain global. Trials and grace use the current access policy. Non-closed subscriptions with delayed checks, cancellation pending or a pending, halted or review phase need review. These counts can overlap. No subscription or pilot terms changed.

Use action audit with shop and optional offset. The server rechecks MFA and administrator membership, records the read and returns entries and more. Each page includes up to 20 CRM or shop review events with action kind, actor and time. No customer or case identifier is returned. Reads of the history itself stay in plan_audit and are excluded from pagination. New changes can shift offset pages. Close and reopen to refresh. No capacity claim for aggregate or audit queries.

Existing Chrome MFA session verified through the admin gateway. Checked Madurai history, one logged audit read, one shop, zero subscriptions needing review, empty filtered results, restored directory and hidden CSV without report access. Rollback SQL tests covered 25 events, isolation, revocation, suspension and restricted export. No persistent role changes. Fresh authenticator verification, recovery drill and approval of launch privileges remain outstanding. For recovery, keep a verified session available, confirm a second approved administrator can sign in independently before any factor reset, and verify revoked access is denied afterward. Never share recovery material. If no authorized recovery path is available, keep operations restricted and escalate to the account owner.

### Local restart

Use separate PowerShell terminals from `D:\BillKart404\.codex\campaigns` after the frozen install, migration and build.

```powershell
docker compose up -d --wait
$env:WA_SEND_ENABLED='false'
$env:WA_OFFER_VERIFICATION='false'
uv run --frozen uvicorn main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --no-access-log
```

```powershell
pnpm --dir apps/web exec next start -H 127.0.0.1 -p 3000
```

```powershell
pnpm --dir apps/admin exec next start -H 127.0.0.1 -p 3001
```

Roll back the web build first, then the API. Keep 038 in place for compatibility with legacy calls. If necessary restore only the operations function from 028 after stopping new clients. Preserve audit records, suspension guards and grants.
