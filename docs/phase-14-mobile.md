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

Outputs live under app/build/outputs/apk and app/build/outputs/bundle. The development package in.billkart.merchant.dev is provisional. Install app/build/outputs/apk/debug/app-debug.apk on a dedicated emulator with adb install -r and run adb reverse tcp:3000 tcp:3000. Target that emulator explicitly with adb -s if multiple devices are present. Run the web app on the same computer. Do not use this loopback build on an untrusted device.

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
