# Phase 19 release candidate and launch runbook

**Decision — hold public launch.** This branch prepares a candidate. A passing CI run does not approve deployment. At preparation the repository listed no GitHub environments. No infrastructure, DNS, public registration, live payments or communications have been enabled by this change.

## Release notes

- New shop creation defaults to closed without a policy. In managed pilot mode a single-use, unexpired invitation tied to the verified account is required unless public registration was separately enabled. This controls shop creation only. Login, profile edits and access to existing receipts are separate.
- Operations reports registration status and the current activation limit. Every shop still needs MFA administrator approval and activation. The initial cap is five. Raising a cap never enables sales automatically. Public signup does not grant paid features.
- Readiness requires migration 041, enabled controls, selected runtime grants, a policy row and a valid active count. Managed environments reject local mode. The v1 save-shop operation returns 403 for closed registration. The operations response adds capacity and registration_open. Existing pilot action names and confirmations are retained.
- The production API workflow checks attestations before requesting AWS credentials. This only covers the manual ECS update. The first infrastructure deployment, database, web and mobile releases each need separate reviewed changes.

## Candidate recheck

The Phase 18 branch at a57eebd contained 51 commits beyond main at b51f553. Main was still at the Phase 0 bootstrap and GitHub reported zero deployment environments. Recheck before release. After owner review, integrate the cumulative candidate through a reviewed pull request. Require a successful push CI run on the resulting main revision. Never promote the bootstrap build or reuse branch approvals as launch evidence.

Both rollout jobs run `infra/revision-check.sh` after environment review and before configuring AWS credentials. They require main, the checked-out commit, the current GitHub main tip and successful push CI for that revision to agree. If main moved, stop and review the new candidate. This is a point-in-time check. Keep the release window controlled through rollout. For emergency rollback follow the approved prior-digest restoration procedure in Phase 16.

Migration 041 keeps the existing v1 readiness response. Missing schema, disabled or misbound intake controls, missing selected function grants, elevated runtime roles or direct runtime writes to pilot policy, enrolments or invitations block readiness. The database check validates trigger bindings and the presence of conditions. Review condition bodies and function definitions separately for drift. Local policy is intentionally rejected in managed mode. Closing intake automatically clears public registration. Existing invitations and pilot memberships remain intact.

Local SQL tests applied 041 twice and rolled back temporary grant, trigger and registration changes. Disabling the credit or suspension control, revoking pilot reporting or granting a gateway role access to update registration each blocked readiness. Reopening after emergency closure denied an uninvited shop. The restored disposable database passed the new restricted-role check. Local HTTPS and WSS probes rejected the unhealthy candidate and recovered. The revision script accepted the actual main checkout in a read-only check. This verifies the script only. No cloud deployment was attempted.

## Owner setup in order

1. Confirm domain ownership, region, separate staging and production accounts, staging spend ceiling and approved load window. Assign the release reviewer, security reviewer and support lead. Approve provisioning separately. Follow [environment setup](phase-16-infrastructure.md) for AWS, Vercel, DNS, Supabase, protected secrets and alarms. Use separate provider projects and authorized callback URLs. Never send credentials over chat.
2. In [repository environments](https://github.com/JayaSurya404/BillKart404/settings/environments) create staging and production with main-only deployment rules, independent required reviewers and no bypass or self-review. Verify rules before trust or credentials. Keep role and origin variables environment-scoped. Review the full branch difference against main before merging. A branch push cannot start the manual rollout.
3. Finalize business name, pricing, taxes, retention, terms, privacy and grievance contacts with qualified reviewers. Confirm support hours, emergency escalation and a tested customer contact channel. Arrange independent security review. Do not publish draft policies.
4. Finish provider engineering and onboarding. Razorpay is test-key only. Complete merchant KYC, authorize a separately reviewed live integration, then explicitly approve the merchant, amount and refund for each live test. Phase 12A sandbox verification is included via 73aab8c. Sends remain disabled. Qualify the production sender and templates separately. Verify opt-in, template category, signed callbacks, delivery, opt-out and fallback receipts. No test-mode result counts as live evidence. Keep campaigns and sponsorships unavailable until separately qualified.
5. Verify [staging and recovery](phase-17-resilience.md) on the release build, including real devices and representative concurrent checkout load. Authorize a limited pilot separately using the [merchant guide](phase-18-pilot.md). Complete 3–5 agreements, physical QR tests, staff training and multiple peak periods. Record feedback, bank deposits and issue closure privately.
6. Review each row below against the final main commit. Owner approval for public registration is separate from approval of the release and rollout. Keep registration private until expressly authorized.

## Evidence register and promotion

All rows are pending in the target environment. Keep dated evidence, independent reviewer and exact revision in the restricted release record. Only after review, set the corresponding production environment variable to the full 40-character main commit SHA. Do not set repository-wide defaults. The script compares attestations, it cannot independently validate underlying evidence.

| Variable | Required evidence |
| --- | --- |
| APPROVED_PILOT_SHA | Signed pilot closeout, QR and device delivery, peak periods, feedback and resolved defects |
| APPROVED_PAYMENTS_SHA | Real UPI capture, provider refund, statement and bank settlement reconciliation, external tender and cash reporting |
| APPROVED_MESSAGING_SHA | Live authorized WhatsApp receipt and pickup delivery, opt-out denial |
| APPROVED_SECURITY_SHA | Login, MFA recovery and revocation, cross-tenant denial, entitlement enforcement and independent review |
| APPROVED_RECOVERY_SHA | Managed restore, RPO at most 5 minutes, RTO at most 60 minutes, rollback and alerts tested |
| APPROVED_MOBILE_SHA | Signed Android app and PWA on physical devices, offline recovery and delivery |
| APPROVED_CAPACITY_SHA | Authorized staging measurements and error and latency budgets for the requested wave |
| APPROVED_LEGAL_SHA | Tax, invoice, privacy, retention and terms sign-off |
| APPROVED_SUPPORT_SHA | Staff rota, contact and incident escalation exercise |
| APPROVED_RELEASE_SHA | Owner authorization for this commit, rollout scope, window and rollback lead |

Run Foundation on main. After approval use Actions → Approved API rollout → main with promotion off for staging. Confirm staged digest, HTTPS readiness, account isolation, real login and restricted checkout. For an authorized production run select promotion. That run stages again. Verify the new staged digest and smoke tests before approving the production job. Match deployed digest and task revision to staging. Revoke attestations after the window. Never retry an ambiguous payment to test a deployment.

## Database change and recovery

1. Check migration history and schema drift in a disposable restore. For a database last migrated through 030 apply `database/migrations/031_launch.sql`, `032_gateway_recovery.sql`, `033_settlement_checks.sql`, `034_bill_credits.sql`, `035_crm_scope.sql`, `036_subscription_balance.sql`, `037_campaign_consent.sql`, `038_operations_reporting.sql` then `039_sponsor_reporting.sql`, `040_pilot_monitor.sql` and `041_release_readiness.sql` with the restricted migration operator and psql ON_ERROR_STOP. Pause register writes before 034. Drain old gateway workers before 032 and start the matching API build afterward. On a clean database use the reviewed numbered order in scripts/identity.mjs without the local seed. Do not replay old migrations over production. Confirm 022 messaging configuration separately.
2. Record backup, last transaction, active count and previous application revisions. Quiesce intake before migration. Verify no local policy in the target. Keep the policy closed initially. The following is for an approved database operator in the target only.

```sql
INSERT INTO identity.pilot_policy(mode) VALUES('closed')
ON CONFLICT(singleton) DO UPDATE SET mode='closed', public_registration=false;
SELECT identity.release_ready(true);
```

3. Require true and check the new API readiness before exposure. Keep registration closed during smoke tests. For authorized pilot onboarding, change mode to pilot and keep public_registration false. Insert one launch_invites row per approved Supabase actor with a short expiry using bound parameters in the private operator session. Verify consumption after shop creation. Revoke unused invitations when ending a pilot. Never store actor lists in source control.
4. With separate approval update only capacity on the singleton row in sequence 5 → 25 → 100 → 500 → 1,000. Check the new limit and actual cohort in Operations. Do not set a cap below active count. Higher waves require new engineering review. Public registration requires a separate change to public_registration and a signed-out and signed-in check. A new account must still be unable to sell before activation.
5. On a bad rollout close intake with the SQL above, pause affected merchants and stop any provider work through its own controls. Revert to the previous compatible API and web revisions per [rollback](phase-16-infrastructure.md). Keep migrations through 041, the closed policy and ledger. Verify the rollback build supports the current cohort and schema. Reopening intake leaves public registration off unless separately enabled. Review outstanding invitations and active shops before reopening. Never drop protective triggers or restore over a live writer. Reconcile in-flight payments, refunds, consent changes and pending jobs before reopening.

## Monitoring and customer support

At cutover, every 15 minutes for the first hour, each peak and daily for seven days, record the revision, active cohort, order and paid count deltas, gross and processed refunds. Compare Operations with the finance ledger and bank. Monitor HTTPS readiness, ECS desired versus healthy tasks, 5xx, latency, queue backlog, Redis evictions and database headroom. Confirm paid kitchen delivery on a physical device. Require two stable peak periods and explicit wave approval before expansion. Stop expansion for an alert, support backlog or any unexplained discrepancy.

For a missing receipt ask for the shop, approximate time and short order reference through the approved private support channel. Never request an OTP, PIN, card details or screenshot. Verify ownership before sharing status. Check the server payment record, kitchen queue and provider reconciliation. Tell the customer to avoid paying again while verification is pending. For a return, verify the balance and report the actual refund state. Do not promise settlement dates. For messaging complaints stop further sends, check consent and offer a paper receipt. Escalate any duplicate charge, lost order or data disclosure immediately using the [incident procedure](phase-17-resilience.md). Record a masked case reference, assigned owner, next update and confirmed resolution.

## Local checks

Run frozen installs, `pnpm infra` and `pnpm verify`. Run `bash tests/launch.sh` in Git Bash and the launch and pilot SQL files through local Compose as in CI. Both SQL fixtures roll back. Check readiness, signed-out Operations, cash checkout and PWA offline recovery. Local capacity changes test admission logic only. Managed restore, external delivery, paid traffic and bank deposits require separate evidence.

For an existing isolated local worktree use the [exact startup commands](phase-16-infrastructure.md#local-restart) after migrating. Check http://127.0.0.1:8000/health/ready for two true values. Confirm local policy remains local, public registration is false and the managed readiness result is false.

```powershell
docker compose exec -T postgres psql -X -U billkart -d billkart -c "SELECT mode,public_registration,identity.release_ready(false),identity.release_ready(true) FROM identity.pilot_policy"
Get-Content -Raw tests/launch.sql | docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U billkart -d billkart
& 'C:/Program Files/Git/bin/bash.exe' tests/launch.sh
```

Expect the launch fixture to finish with ROLLBACK and the shell checks to pass. Both commands exercise local controls only.
