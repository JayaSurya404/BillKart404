# BillKart for Android

BillKart is the native Java client in this directory. The launcher uses Android views and connects directly to the same API and identity project as the hosted web app. Chrome is used for Google account selection and legal links. A browser session and an Android session are separate. The older Capacitor and hosted browser packages are separate experiments.

## Build the review release

Use JDK 21, SDK 36 and the checked-in Android wrapper. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY from the authorized review environment. Never add a service-role key or a private signing file. From apps/mobile/native on Windows run

    ..\android\gradlew.bat assembleRelease bundleRelease testReleaseUnitTest lintRelease

Use apksigner on the unsigned release APK and jarsigner on the release AAB with the existing private review keystore outside Git. Verify the APK signer against the app links association. Run bundletool validate on the signed AAB. For an existing installation use the same signing identity and a higher version code. The launcher label is BillKart, version 1.3.0, code 4, package in.billkart.merchant.nativeapp.

## Review paths

- Sign up or sign in with Google. Choose Open BillKart in the browser after authentication. The application redeems the one-time code with the device verifier. Create a shop or join using a private invitation. Keep staff roles separate. An independent account does not automatically get the owner's data.
- Set opening times and tax status, publish products and share a shop or counter QR. A customer can open the verified HTTPS menu link, take a QR photo, select an image or paste a shop link or code without an account. The app only accepts its configured host and menu path or a bare UUID.
- Confirm a server quote. Staff can collect cash with change or record external UPI and terminal payments. Confirm payment separately from kitchen progress. Dashboard net sales exclude simulated gateway amounts.
- Retail and service bills use a server preview before confirmation. A pending sale or credit must be recovered with its original identifier. Cash drawer entries, credits, refunds and stock changes have separate meanings. Reconcile the register before repeating any request after a lost response.
- Verify invitation revocation and owner-only features on separate accounts. Check finance with an accountant account. Check kitchen pagination and updates, customer privacy cases, campaign requests, WhatsApp status and subscription access.

## Release boundary

This build uses the shared review infrastructure and its public endpoints. The only shop chosen is the one the user selects. No embedded demo shop, checkout override or synthetic login is included. Local device storage protects sessions, the latest guest cart and recovery identifiers. Signing out clears local app data. A cart is restored only for its original menu. The app does not process payments offline.

The review package has no live payment or messaging credentials. It does not implement every web tool. Email sign-in, browser printing and exports, live kitchen socket notifications, customer self-service privacy tools, paid checkout and admin operations require separate verification or implementation. Use non-sensitive review data. Confirm physical Google callback, QR camera quality, merchant permissions, receipt recovery and accessibility before wider distribution. Public Play distribution requires a final package/signing decision, production endpoints, updated app links, notification setup, privacy and store review. Do not publish the review bundle to the store.

The storefront illustration is the project's existing web shop artwork rendered as a local resource. No remote webpage is loaded to draw app screens.
