# Phase 17 verification and incident response

Local engineering evidence only. Staging qualification remains open. No production traffic, new gateway charges or external messages were needed.

## Threat model and evidence

| Boundary and failure | Control and local evidence | Remaining exposure |
| --- | --- | --- |
| Guest QR to API. Stale totals, retries, abuse | Reprice on the server, limit requests, keep durable attempts. Exercise cash checkout and competing claims in tests/live_queue.py and tests/cash.mjs. | Shared IP throttling and peak checkout mix need staging measurements. |
| Merchant to tenant records. Revoked staff or guessed shop | Check current membership, admin MFA and PostgreSQL policies. Run API identity tests, operations SQL and restricted role restore check. | Repeat with distinct staging identities, including active sessions after revocation. |
| Payment provider to ledger. Duplicate capture or refund | Keep external tenders separate from server-verified capture. Check journal amounts in tests/payment_coverage.sql and cash and refund invariants in API tests. | Compare provider exports, settlements and outstanding refunds before cutover. Local checks cannot establish provider balances. |
| PostgreSQL to worker and Redis. Missing notification | Recover from durable events, refresh from the board and check delivery after a failed publish. | Measure backlog age after prolonged outages. Recheck consent before messaging. |
| Customer input to responses and retained data | Validation returns a generic private, no-store 422. A regression checks for reflected input. Retention SQL hides expired profiles, purges stale visits and checks grievance unlinking and opt-out preservation. | Review log access, deletion after restore, vendor retention, notice and grievance process with an independent reviewer. |
| Build to deployment. Dependency or secret exposure | Frozen installs, pnpm audit, pip-audit of frozen requirements and Gitleaks history scan. No known findings in these scans after targeting glob and tar in Capacitor CLI tooling. Android sync and builds checked after major overrides. | Review overrides on CLI upgrades. Restrict release credentials and rotate any exposed key. Scans cannot certify absence of defects. |

Chrome checked eight signed-out routes at 320, 390, 920 and 1440 pixels with axe at 390 and 1440. Repeat on a physical Android device with TalkBack, Tamil text, sign-in, offline recovery and QR checkout before sign-off. No device was connected.

## Reproduce on isolated local infrastructure

Run `pnpm install --frozen-lockfile`, `uv sync --locked`, `pnpm infra` and `pnpm verify`. Start the API and production web build in separate terminals from the repo root.

```powershell
uv run --frozen uvicorn main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --no-access-log
pnpm --dir apps/web exec next start -H 127.0.0.1 -p 3000
```

With Chrome and k6 1.4.2 on the test host, keep the API worker running for the queue test. Allow at least a minute between load runs to clear rate windows.

```powershell
uv run --frozen python tests/live_queue.py
node tests/cash.mjs
node tests/operations.mjs
node tests/pwa.mjs
node tests/landing.mjs
node tests/load.mjs 50
Start-Sleep -Seconds 65
node tests/load.mjs 1000
Start-Sleep -Seconds 65
node tests/load.mjs 1250
```

Each virtual user waits its turn and reads a disposable shop menu once through loopback. Every response matched the shop and 2,250 paise price. The local threshold was p95 below 1,500 ms with zero failed checks or requests.

| Requests | Spacing (ms) | Reads/s | HTTP p95 (ms) | HTTP p99 (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 40 | 24.93 | 226.41 | 300.66 |
| 1,000 | 40 | 25.00 | 39.30 | 51.04 |
| 1,250 | 80 | 12.50 | 38.02 | 44.27 |

The largest sample deliberately reduced throughput to respect per-IP limits. These runs establish neither simultaneous checkout capacity nor a production SLA. Obtain owner approval for the staging target and budget. Agree on traffic mix and thresholds, then measure 1,000 active users and higher stages with reads, checkout, concurrent shops and worker recovery. Stop on any isolation, duplicate payment or data integrity failure. Record latency, errors, resource saturation, queue lag and ledger differences.

## Recovery drill and incident procedure

Follow [Phase 16](phase-16-infrastructure.md) for infrastructure. Build with `docker build -f infra/api.Dockerfile -t billkart-phase16:local .` and run `uv run --frozen python tests/infrastructure.py`. The local drill rejected an invalid socket ticket and a deployment with unavailable Redis, then checked recovery. Disposable databases held schema and a synthetic cash sale. Dump took 0.55 s and restore with checks took 3.29 s. Total 12,500 paise, tender 15,000, change 2,500, token 1 and drawer-to-sales entry matched. Repeating receipt confirmation left one journal entry.

1. Assign an incident lead and record UTC start, affected tenants, last verified transaction and symptoms. Restrict affected writes and outbound jobs. Preserve redacted evidence. Escalate suspected disclosure immediately to the privacy owner.
2. For a bad release, revert to a compatible known-good image and check readiness. For data loss, fence old writers and restore a managed point-in-time backup to an isolated target. Keep external delivery disabled. Never overwrite the source during diagnosis.
3. Compare order references, event cursors, ledger totals by tender, refunds and provider settlement records. Check role isolation, revoked access and deletion or consent changes since the backup. Resolve ambiguous payments individually before replay. Never blindly retry charges or sends.
4. Record the gap to the last recoverable commit and elapsed time until verified service. Seek owner approval for production cutover, enable one writer, drain verified pending work and monitor errors and duplicates. Record decisions, communications and corrective actions.

Targets remain RPO at most five minutes and RTO at most one hour. Require a timed managed failover and restore with representative volume, backup access checks and alert delivery. The local dump excludes detection, provisioning and traffic recovery. Keep rollout blocked pending qualification, operational review and resolution of critical security, high-severity payment or isolation issues and any data loss. Arrange independent security and compliance review before broad release.
