# Releasing the Android app to Google Play

Written October 10, 2026 for audit findings F7 and V24. The build changes are in
`apps/android-camera/app/build.gradle.kts`. Everything marked **Owner** needs the
Play Console or a private key, so it cannot be done from the repository.

## What the build now does

- `versionCode` and `versionName` come from Gradle properties
  (`-PbeaconVersionCode`, `-PbeaconVersionName`), defaulting to `1` and `0.0.0`.
  Play refuses an upload whose `versionCode` it has already seen, so raise it for
  every upload.
- The release build is signed when these environment variables are set, and
  unsigned otherwise (the previous behaviour):
  `BEACON_UPLOAD_KEYSTORE` (path), `BEACON_UPLOAD_KEYSTORE_PASSWORD`,
  `BEACON_UPLOAD_KEY_ALIAS`, `BEACON_UPLOAD_KEY_PASSWORD`. Nothing about the key
  is stored in the repository, and none of it may be.
- Code shrinking (R8) is **still off**. Turning it on without a device pass risks a
  launch crash in WebRTC, MediaPipe or the JSON parsing, so it needs its own change
  with keep rules and a real-device test of live view, talk and clips. The release
  APK is large (about 117 MB unsigned) because of that and because MediaPipe ships
  even though smart detection is off (V62); build an AAB so Play delivers a
  per-device split.

## Owner steps, in order

1. **Create the upload key** and keep it outside the repository, backed up in a
   password manager. Losing it is recoverable through Play, but slow.

   ```bash
   keytool -genkeypair -v -keystore beacon-upload.jks -alias beacon-upload \
     -keyalg RSA -keysize 4096 -validity 10000
   ```

2. **Create the app** in the Play Console with the package name
   `com.beaconsecureview.camera` and accept **Play App Signing**. Google then holds
   the key that signs what users install; your upload key only proves uploads are yours.
3. **Build the bundle** with the production address:

   ```powershell
   $env:BEACON_UPLOAD_KEYSTORE = 'C:\keys\beacon-upload.jks'
   $env:BEACON_UPLOAD_KEYSTORE_PASSWORD = '...'
   $env:BEACON_UPLOAD_KEY_ALIAS = 'beacon-upload'
   $env:BEACON_UPLOAD_KEY_PASSWORD = '...'
   $env:BEACON_RELEASE_API_URL = 'https://beacon.builtbysai.com'
   # Required: a signed release without it is refused (the placeholder address cannot reach any server).
   $env:BEACON_RELEASE_WEB_URL = 'https://beacon.builtbysai.com'
   apps/android-camera/gradlew.bat -p apps/android-camera :app:bundleRelease `
     -PbeaconVersionCode=2 -PbeaconVersionName=0.1.0
   ```

   The bundle is `app/build/outputs/bundle/release/app-release.aab`.

4. **Add the Play signing certificate to App Links.** Play Console, App integrity,
   shows the SHA-256 of the key Google signs with. Add it as a second fingerprint in
   `apps/web-viewer/public/.well-known/assetlinks.json`, which today lists only the
   private-alpha debug key (ADR 0034), and deploy the web build. Until then the
   `https://beacon.builtbysai.com/pair` and `/auth/mobile` links open in the browser
   instead of the Play-installed app. Android verifies this with `autoVerify`.
5. **Start with internal testing**, then closed testing. Check in the Play Console
   help whether your account type requires a minimum number of testers for a number
   of days before production access; new personal accounts have had such a rule.
6. **Complete the declarations**, which reviewers read closely for a camera app:
   - Data safety: the app sends video and audio only to the owner's own household
     (live view) and uploads clips to the owner's Google Drive. Account email,
     device identifiers and push tokens go to Beacon's server. Do not claim
     end-to-end encryption: the server unwraps recording keys (audit V6).
   - Foreground service types `camera` and `microphone`
     (`FOREGROUND_SERVICE_CAMERA`, `FOREGROUND_SERVICE_MICROPHONE`): Play asks for a
     description and a short video showing the persistent notification and the
     camera-in-use state. The app already shows a notification while capturing.
   - `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` is restricted. A camera that must keep
     running is a listed use, but it needs justification; remove the permission if
     you would rather avoid the review (the app then relies on the user changing the
     setting by hand).
   - Privacy policy URL (use the Trust page or a dedicated page), content rating,
     target audience (adults), and the account-deletion URL. In-app deletion
     exists; Play also wants a web URL.
7. **Cast to TV** is a web and desktop feature (ADR 0097): the receiver is
   registered as application `E850DDA7` and needs no Play step.

## Still open after this change

- Run the release build on a real device: sign-in, pairing, live view, talk, a motion
  clip, push, and the App Link.
- Toolchain age and dependency scanning (V24): compile and target SDK are 35, and
  there is no Gradle dependency-vulnerability check in CI yet.
- R8 and a per-ABI bundle (V62).

## Package-size QA

The default debug APK remains universal. To compare an architecture-targeted
debug APK on the same source, use the following from the Android project:

- Baseline: `./gradlew --offline :app:assembleDebug`
- ARM64: `./gradlew --offline -PbeaconQaAbi=arm64-v8a :app:assembleDebug`

Use separate build output directories when comparing both artifacts, and the
same version, SDK, dependency lockfile and smart-detection setting.

On the January 1, 2027 baseline (`d604407`), matched local debug builds were
69,489,274 bytes (universal) and 33,688,850 bytes (ARM64), a 51.52% reduction.
Both had the same package identity, version, minimum/target SDK and debug
certificate; all 531 retained non-signature and ARM64 entries were
byte-identical. Only the other native architectures were omitted. This is a
debug packaging measurement, not a smaller published release or a physical
upgrade/compatibility test.

The QA property does not change release APKs or Play bundles. Before offering a
smaller release download, define architecture selection and update routing,
preserve a universal fallback, verify signed package contents and upgrades on
supported devices, and test pairing retention, visible camera capture, privacy,
audio and clips. Do not replace the universal download based on the QA result.

## Dependency lockfile

`apps/android-camera/app/gradle.lockfile` pins the release dependencies; the weekly dependency-audit workflow scans it with OSV (V24). After changing a dependency, refresh it with `./gradlew :app:dependencies --write-locks` and commit the result. The smart-detection runtime is excluded unless `-PsmartDetectionEnabled=true` (V62).
