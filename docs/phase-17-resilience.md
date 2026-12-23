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
| Build to deployment. Dependency or secret exposure | Frozen installs, pnpm audit, pip-audit of frozen requirements and Gitleaks history scan. The latest local review found one Pillow advisory. See the local recheck below. Android sync and builds checked after major overrides. | Review overrides on CLI upgrades. Restrict release credentials and rotate any exposed key. Scans cannot certify absence of defects. |

Chrome checked layout at 320, 390, 920 and 1440 pixels with axe at 390 and 1440. See the physical Android recheck below.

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

The original single-shop benchmark used staggered, one-time loopback menu reads. Every response matched the shop and 2,250 paise price. The local threshold was p95 below 1,500 ms with zero failed checks or requests.

| Requests | Spacing (ms) | Reads/s | HTTP p95 (ms) | HTTP p99 (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 40 | 24.93 | 226.41 | 300.66 |
| 1,000 | 40 | 25.00 | 39.30 | 51.04 |
| 1,250 | 80 | 12.50 | 38.02 | 44.27 |

The largest sample deliberately reduced throughput to respect per-IP limits. These runs establish neither simultaneous checkout capacity nor a production SLA. Obtain owner approval for the staging target and budget. Agree on traffic mix and thresholds, then measure 1,000 active users and higher stages with reads, checkout, concurrent shops and worker recovery. Stop on any isolation, duplicate payment or data integrity failure. Record latency, errors, resource saturation, queue lag and ledger differences.

## Local recheck

Run the commands above on the isolated stack. Use the [safe restart commands](phase-16-infrastructure.md#local-restart) to keep external messaging off. On the test laptop, prepend the k6 directory to PATH in PowerShell before running the load commands.

~~~powershell
$env:Path = "$env:USERPROFILE/.billkart/tools/k6-v1.4.2-windows-amd64;$env:Path"
~~~

The runner now creates two disposable shops with coffee priced at 2,250 and 3,750 paise. It schedules pairs of reads at 80 ms intervals for the first two stages and 160 ms for the largest stage. Each shop must receive half the requests. Check the shop name, price, total checks, latency and errors. Stop on a mismatch. Use the SQL tests in CI for payment coverage, operations and retention.

| Total reads | Per shop | HTTP p95 (ms) | HTTP p99 (ms) | Failed reads |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 25 | 64.93 | 132.09 | 0 |
| 1,000 | 500 | 42.71 | 73.67 | 0 |
| 1,250 | 625 | 42.61 | 58.54 | 0 |

The queue test granted a kitchen role through an invitation and then revoked it. The open socket and a reconnect with a ticket issued before revocation both closed with code 1008. The test allows 20 seconds for the regular authorization check. Worker recovery, 16 unique tokens, refund contention and both external tenders passed locally. Provider statement reconciliation remains open.

The extended recovery drill restored two shops with the same cashier revoked from one before backup. Under the restricted database role only the remaining shop was visible. Cleanup removed an expired customer profile and retained the opt-out. Retrying the sale preserved one journal entry. The full local run took 0.69 seconds to dump and 3.92 seconds to restore and check. Before enabling any restored writer, reconcile all revocations, deletions and consent changes since the snapshot. Keep sending disabled until verified.

The JavaScript audit reported zero findings. The Python audit flagged Pillow 13.0.0. [Pillow advisory GHSA-rr9w-vmjp-9cg9](https://github.com/python-pillow/Pillow/security/advisories/GHSA-rr9w-vmjp-9cg9) identifies 13.1.0 as patched. The package registry still listed 13.0.0 as latest during this run. BillKart does not call ImageMath. Tests reject TIFF even when labelled PNG. Keep the finding open, refresh the lockfile when the patched release is available and rerun photo and dependency checks.

## Physical Android recheck

On the Android 36 phone, the installed debug APK matched the local APK by SHA-256. The owner confirmed TalkBack spoke both launcher actions, Merchant dashboard and Account & sign-in. TalkBack and touch exploration were returned to their original off state. Speech was verified for those two controls only.

The launcher opened the installed standalone PWA with the existing merchant session. At 411 CSS pixels, the loaded dashboard, Tamil home, Tamil login and signup, disposable guest menu, reviewed cart and unpaid status had no horizontal overflow or automated axe violations under the selected WCAG A and AA rules. This did not repeat OAuth, camera scanning or Tamil speech verification.

To repeat on the local stack, use the [startup commands](phase-16-infrastructure.md#local-restart) and the following PowerShell commands with only the test phone connected. Verify that both reverse ports are free first.

~~~powershell
adb devices
adb reverse --list
adb reverse --no-rebind tcp:3000 tcp:3000
adb reverse --no-rebind tcp:8000 tcp:8000
adb shell am start -W -n in.billkart.merchant.dev/.MainActivity
~~~

1. Check both launcher controls with TalkBack and restore the prior accessibility settings. Open the dashboard and confirm the signed-in workspace loads. Check Tamil text at /ta, /login?lang=ta and /signup?lang=ta.
2. Use a disposable menu URL and a cart with variants and modifiers. Removing the USB web route triggered the dashboard fallback but twice failed to reproduce a guest outage. For a reliable guest drill stop only the local web server in its terminal. Reload and tap Try again while offline. The fallback must remain available. Only the two icons and offline document were present in the shell cache.
3. Restart the web server, restore any removed route, and tap Try again. The original menu and cart returned. Using the fixture from tests/cash.mjs on the phone, the cart showed ₹348.50 before discounts and fees. Server verification returned ₹333.50. Explicit submission, reload and a status check yielded one unpaid order with no payment or token. No real funds or merchant records were used.
4. Remove the disposable shop and its test cart keys. Remove only the routes created for this session with `adb reverse --remove tcp:8000` and `adb reverse --remove tcp:3000`. The temporary Chrome debugging forward and both USB routes were removed after this run.

## Recovery drill and incident procedure

Follow [Phase 16](phase-16-infrastructure.md) for infrastructure. Build with `docker build -f infra/api.Dockerfile -t billkart-phase16:local .` and run `uv run --frozen python tests/infrastructure.py`. The local drill rejected an invalid socket ticket and a deployment with unavailable Redis, then checked recovery. Disposable databases held schema and a synthetic cash sale. Dump took 0.55 s and restore with checks took 3.29 s. Total 12,500 paise, tender 15,000, change 2,500, token 1 and drawer-to-sales entry matched. Repeating receipt confirmation left one journal entry.

1. Assign an incident lead and record UTC start, affected tenants, last verified transaction and symptoms. Restrict affected writes and outbound jobs. Preserve redacted evidence. Escalate suspected disclosure immediately to the privacy owner.
2. For a bad release, revert to a compatible known-good image and check readiness. For data loss, fence old writers and restore a managed point-in-time backup to an isolated target. Keep external delivery disabled. Never overwrite the source during diagnosis.
3. Compare order references, event cursors, ledger totals by tender, refunds and provider settlement records. Check role isolation, revoked access and deletion or consent changes since the backup. Resolve ambiguous payments individually before replay. Never blindly retry charges or sends.
4. Record the gap to the last recoverable commit and elapsed time until verified service. Seek owner approval for production cutover, enable one writer, drain verified pending work and monitor errors and duplicates. Record decisions, communications and corrective actions.

Targets remain RPO at most five minutes and RTO at most one hour. Require a timed managed failover and restore with representative volume, backup access checks and alert delivery. The local dump excludes detection, provisioning and traffic recovery. Keep rollout blocked pending qualification, operational review and resolution of critical security, high-severity payment or isolation issues and any data loss. Arrange independent security and compliance review before broad release.
