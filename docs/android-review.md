# Android and hosted web review

28 December 2026. The current Android client is [BillKart](../apps/mobile/native/README.md). The older hosted launcher and the Capacitor prototype are excluded from this delivery.

The review web deployment is billkart404-test-ducrepofw on the existing billkart404-test.vercel.app alias. Changes to the previous hosted web copy consist of the callback text and public association for the Android package. The previous Vercel deployment is billkart404-test-me9hstcub. Roll back to it if the redirect fails. Older versions still need their original signing identity. For Android regressions ship a corrected higher version code, preserving stored data. Review backend details and limits in [hosted recovery](hosted-recovery.md).

Local gates included frozen dependencies, web, admin and API verification, Android release compilation, unit tests, lint, APK signature verification, bundle validation and scanning known private values. The public web, login, signup, anonymous dashboard redirect, cart reload, server quote, PWA installation, offline recovery and cache exclusions were exercised in Chrome. After the free host woke up, readiness reported both services healthy. The Android emulator opened a shop by its code and verified the same INR 40 total. A test shop name belongs to the database and is never selected automatically. No order or payment was submitted in this check.

Review status does not establish authenticated device access, production capacity, provider approvals or permission to process real customer data. See the native README for pending device and feature checks.
