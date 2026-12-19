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

Android 36 x86_64 emulator evidence includes debug APK install, visible merchant home, browser dispatch to shops, account deep link and rejection of an admin route. Chrome offline tests cover cache scope, failed POST and reconnect. No physical installation, authenticated device login or OS-level PWA installation claimed.

## Release gates

The APK and AAB release outputs are unsigned build checks only. Confirm production ID, HTTPS origin and domain ownership. Configure notification credentials outside Git before implementing and testing push enrollment, revocation and delivery. No notification provider, registration or sends are active. Obtain explicit approval for live tests. Back up a release key outside the repository, verify signing certificates and repeat clean builds before distribution. Review subscription navigation and Play declarations before enabling a store release. Increase versionCode for every rollout including a rollback build, distribute native updates through the approved store and retain the last verified source revision.
