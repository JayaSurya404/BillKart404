# Hosted recovery and defensive checks

27 December 2026, isolated review environment. Use test data only. No live money or messages.

## Results

- Free Render wake-up before the admission rollout took 24.9 seconds for the web menu. Chrome displayed the waiting message and recovered without reload. Native 1.2 loaded the same menu on Android 36 with no USB reverse ports.
- After rollout the readiness endpoint reported PostgreSQL and Redis healthy. Anonymous merchant API, merchant proxy and admin session checks returned 401. Browser cart survived reload. Web and Android verified INR 40 for coffee and tea. No new order placed in that check.
- Chrome PWA install, offline page, private cache exclusion, blocked offline write and recovery passed. Google reached sign-in. Physical merchant callback and authenticated operations remain open.
- Frozen installs, lint, type checks, builds, 80 API tests, three web traffic tests, five Android tests and 11 SQL scripts passed. Local Docker HTTPS and WebSocket checks rejected an unknown ticket and a wrong origin. The unhealthy Redis candidate failed readiness and the healthy image passed again. A disposable local restore verified transaction and privacy invariants.
- Redacted secret checks and comparison against 16 known private values found no matches in 29 hosted documents/scripts, 52 local static assets, 124 APK entries or 128 bundle entries. This is a limited defensive review. Independent security assessment and production capacity testing remain open.

## Operating limits

Cold reads have up to three attempts and a 70 second retry budget. Android applies socket timeouts separately. Writes require explicit reconciliation after a lost response. No automatic replay of orders or payments.

Vercel counters reset per minute per instance and group unknown addresses. Render admission budgets apply per worker, including direct native traffic. Each traffic class shares its budget across users. Normal bodies are capped at 64 KiB, photos at 5 MiB and webhook bodies at 1 MiB. Body read deadlines apply during consumption. Retain business limits in Redis. These controls do not guarantee availability under distributed traffic or cap provider billing.

Free database expiry recorded as 26 January 2027 at 00:00 IST. Plan migration or export before expiry. No managed restore verified. Test Redis is ephemeral. Before production require durable infrastructure, verified database server identity, distributed edge protection, usage alerts and measured load and recovery drills.

## Rollback and repeat

The test service uses the existing pinned revision 54e2052 and restricted staging application. The temporary Render start command loads a snapshot of apps/api/admission.py, registers Admission on render_main.app and runs the existing launch script. It does not track Git. Replace this snapshot with a reviewed import on the next approved release, preserving the staging route restrictions. Never register the middleware twice.

For a staging rollback restore the original start command below and redeploy the pinned revision. This removes the extra admission limits. Check readiness and the test menu again.

    PYTHONPATH=apps/api:/etc/secrets .venv/bin/python /etc/secrets/launch.py

Restore the prior Vercel deployment 3m2jufihe if needed. Retain the Android signing identity for a forward fix with a higher version code. Avoid uninstalling the app to preserve device data.

Local PowerShell from the worktree with the initialized development environment

    pnpm infra
    pnpm verify
    node --experimental-strip-types --test tests/web-traffic.mjs
    docker build -f infra/api.Dockerfile -t billkart-phase16:local .
    $env:WEBSOCKETS_MAX_REDIRECTS='1'
    uv run --frozen python tests/infrastructure.py
    pnpm dev

On the phone open BillKart Native, continue with Google, select the authorized test owner, choose Open BillKart Native and verify the Madurai shop. Check kitchen and billing, reconnect after airplane mode and verify the same shop and orders without resubmitting anything.
