# ADR 0128: Local Android peer diagnostics

## Decision

Debug Camera Mode has an independent, default-off diagnostics action. Opting in
starts a fresh process-local histogram. Reopen the camera menu to read counts.
Stopping clears them and invalidates outstanding attempts. Push enrollment,
camera permissions and event-label consent cannot enable this feature.

The host measures start to WebRTC CONNECTED and explicit ICE restart to the next
CONNECTED callback. A FAILED callback counts once. A restart replaces a pending
attempt. Close discards it. WebRTC callbacks do not identify the ICE generation,
so these are coarse local observations. They cannot establish viewer display
time or glass-to-glass delay. First-frame measurement needs a viewer render
callback. The data structure only accepts fixed phases and outcomes. It keeps
no per-peer history and has no exporter.

## Provider gate

The existing Android Firebase BoM and messaging configuration stay under ADRs
0043 and 0044. No diagnostics SDK, Gradle instrumentation plugin, backend or
billing change is required. The release build rejects consent via BuildConfig.DEBUG.

Before considering a provider build, review the exact resolved SDKs, transitive
dependencies, merged manifests, startup providers and bytecode against the
[Android disclosure](https://firebase.google.com/docs/android/play-data-disclosure).
[Crashlytics opt-in](https://firebase.google.com/docs/crashlytics/customize-crash-reports?platform=android)
can leave local reports pending. A later upload could include earlier exceptions,
installation identifiers or private exception text.
[Performance deactivation](https://firebase.google.com/docs/perf-mon/disable-sdk?platform=android)
disables the SDK for a build. A collection toggle alone cannot establish that
automatic screen, startup and HTTP instrumentation is absent.

Require independent consent for each provider and verify offline with synthetic
failures, restart, revocation, pending-report deletion and captured outbound
traffic that only approved fields leave the device. Reject any provider path
that requires identifiers, automatic traces, private exception content or
pre-consent reports. Keep the local path if these conditions cannot be met.
