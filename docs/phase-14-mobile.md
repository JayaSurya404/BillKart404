# Phase 14 merchant mobile development

## Run locally

From the repository root run pnpm install --frozen-lockfile, uv sync --locked, pnpm infra and pnpm dev. Visit http://127.0.0.1:3000/shops with Chrome. Run node tests/pwa.mjs against a production web build for the installability and recovery checks.

Chrome reported no manifest or installability errors in a temporary normal profile. The offline worker caches only the generic offline document and two icons. It never queues writes. Check order status before retrying any interrupted payment. Bump the billkart-shell version for changed assets and update the cache assertion. A waiting worker activates after old clients close. Roll back by deploying the previous worker with a fresh version. For retirement publish a cleanup worker at the same URL before removing registration.

## Android

Use JDK 21 and Android SDK 36. From the root in PowerShell run

```powershell
pnpm --dir apps/mobile sync
Set-Location apps/mobile/android
.\gradlew.bat :app:assembleDebug :app:bundleDebug :app:assembleRelease :app:bundleRelease
```

Outputs live under app/build/outputs/apk and app/build/outputs/bundle. The development package in.billkart.merchant.dev is provisional. Install app/build/outputs/apk/debug/app-debug.apk on a dedicated emulator with adb install -r and restore both USB routes below. Target that emulator explicitly with adb -s if multiple devices are present. Run the web app on the same computer. Do not use this loopback build on an untrusted device.

The packaged Capacitor home opens shops and account in the system browser. OAuth and session storage stay with the existing browser flow. No native token store, password copy or remote Capacitor bridge. The only development links are billkart-dev://merchant/shops and billkart-dev://merchant/account. They carry no credentials. Release navigation stays disabled until a reviewed HTTPS origin and verified App Links are configured.

Android 36 x86_64 emulator evidence includes debug APK install, visible merchant home, browser dispatch to shops, account deep link and rejection of an admin route. Chrome offline tests cover cache scope, failed POST and reconnect.

## Physical Android verification

On Android API 36 the debug APK opened the merchant web app and the owner confirmed the authenticated Madurai dashboard. Guest checkout ran in the phone web app with a signed-in desktop counter and kitchen. Each mock sale used one ₹25 Filter Coffee.

- Razorpay Test Mode UPI reached collection. The counter rejected ₹25.01 for a ₹25 refund. The provider processed one full refund and the refreshed phone receipt showed the return alongside collection.
- Cash showed ₹30 tender and ₹5 change. External UPI and card displayed “Recorded at counter”. All three reached collection. External records exercise staff entry only. No bank transfer or physical terminal transaction occurred.
- Cancelling an unpaid order produced no payment or token. Removing just the USB web route and reloading showed the offline screen. Restoring the route and tapping Try again recovered the same cancelled order and menu. USB reconnects can clear reverse routes. Check adb reverse --list and restore adb reverse tcp:3000 tcp:3000 on the selected device.

Collected guest receipts with a refundable balance recheck when visible again, on reconnect or via Check refund status. They do not poll continuously. Use the disposable shop in tests/cash.mjs with BILLKART_LIVE_TEST=1 for the collected cash refund on reconnect. Set BILLKART_EXTERNAL_TEST to upi or 1 for external UPI or card. Run BILLKART_CANCEL_TEST=1 separately for cancellation. Roll back by restoring the prior guest receipt component and rebuilding the web app. No schema change is required.

## Release gates

The APK and AAB release outputs are unsigned build checks only. Confirm production ID, HTTPS origin and domain ownership. Configure notification credentials outside Git before implementing and testing push enrollment, revocation and delivery. No notification provider, registration or sends are active. Obtain explicit approval for live tests. Back up a release key outside the repository, verify signing certificates and repeat clean builds before distribution. Review subscription navigation and Play declarations before enabling a store release. Increase versionCode for every rollout including a rollback build, distribute native updates through the approved store and retain the last verified source revision.

## Install and package checks

Open Shops and expand navigation. Install BillKart appears only when the browser offers installation. If the browser already installed the app, use its app launcher. A waiting worker shows a notice on the merchant navigation. Finish pending work and close all BillKart windows before reopening. No forced activation or background writes. Cache billkart-shell-3 accepts only HTTP 200 HTML for the fallback and PNG responses for the two icons.

Run `node tests/pwa.mjs` for the narrow Chrome viewport. In an isolated temporary Chrome profile, `$env:BILLKART_INSTALL_TEST='1'; node tests/pwa.mjs` installs the PWA, selects standalone mode, verifies launch at /shops and removes that test installation. The automated install opened a browser tab by default before explicitly choosing window mode. Both runs checked offline retry, blocked POST, the three allowed cache entries and recovery. This does not test an interactive installation prompt or a live upgrade with a pending order.

Debug alone registers the two development links and the merchant plugin. The unsigned release opens a static packaging preview with no sign-in or sales. Do not distribute it. From the repository root after building run `uv run --frozen python tests/mobile_packages.py`. CI runs the same checks for both APKs and both bundles. These checks look for development routing, wrong entry pages, unexpected configuration, key filenames and selected secret markers. They cannot establish the absence of all secrets. Roll back the PWA with a fresh cache version. Keep release navigation disabled during rollback.

Android 36 BillKart14 emulator installed the debug APK and displayed the merchant home after an initial Android System UI stall. Shops dispatched to Chrome first-run setup. Account resolved to the app, the operations route had no handler and a query-bearing shops link left the launcher in front. The subsequent physical test is documented below.

### Physical retest of the updated APK

On the Android 36 I2304 phone the debug signing check passed. Installing with `adb install -r` preserved the existing session and the installed base APK hash matched the local build. Cold launch showed the merchant workspace. The dashboard button opened the installed Chrome PWA and the account link opened My account. The operations and admin links had no handler. Adding a query to the shops link left the launcher in front.

Removing the web route and opening shops showed the offline fallback. Retry while disconnected stayed offline. Restoring the web route and retrying recovered the signed-in Madurai owner dashboard. Products & QR and Kitchen queue opened. With the web route alone, the queue showed Polling. Adding the live API route restored Live without reloading. No new OAuth sign-in, sales, messages or kitchen state changes were part of this retest.

With only one approved, trusted device connected, use these commands from the repository root. The second mapping makes the local authenticated API reachable from the device. Use only during development and remove both mappings after testing. Do not bind these services to a LAN address.

```powershell
adb devices
adb install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb reverse --no-rebind tcp:3000 tcp:3000
adb reverse --no-rebind tcp:8000 tcp:8000
adb reverse --list
adb shell am start -W -n in.billkart.merchant.dev/.MainActivity
```

If a mapping already exists, verify its destination before making any change. After the session use `adb reverse --remove tcp:8000` and `adb reverse --remove tcp:3000` for the mappings created here. USB reconnects may drop both.

### Restart this local build

Use three PowerShell terminals in `D:\BillKart404\.codex\campaigns` after the build.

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
