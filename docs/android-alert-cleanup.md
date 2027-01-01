# Android alert cleanup proposal

Status: design only. Hold integration pending scoped confirmation and coordinated client support.

## Current behavior

WebShellActivity delegates disablePush to stopFirebaseMessaging. NotificationConsentStore
reads the ID, then asynchronously writes disabled consent, removes the ID and resets
staleness. Firebase auto-init stops and token deletion is best effort. An SDK error
or activity loss can prevent the ID reaching JavaScript. BeaconFirebaseMessagingService
checks consent on receipt. Local suppression and provider deletion are separate outcomes.

NativeBridge returns the ID or null. android-push suppresses DELETE errors. Settings
reads enabled and offers enable after restart when off. Sign-out also catches removal
errors. Signed-in sync can start registration from an earlier enabled/stale snapshot.
WebShellActivity accepts pushEnabled unconditionally, including after disable.
Native consent has no session binding. POST binds a fresh ID to the authenticated
session and can replace a prior registration by provider fingerprint or by user,
installation and channel. A late POST can therefore create a different live ID.

## Why retry cannot always finish

notification-routes.ts authenticates state changes and validates the ID.
postgres-notification-repository.ts updates only an active row matching ID,
user and session. A successful update followed by successful audit returns 204.
Invalid, absent, revoked and out-of-scope IDs yield indistinguishable 404s.
Session revocation also revokes subscriptions, without giving this bridge an
individual receipt. A committed update followed by audit failure or a dropped
response can leave every subsequent attempt returning 404, exactly like a
different session trying to remove a still-active row. A fresh login even for
the same user cannot prove cleanup. ID-only storage cannot resolve this ambiguity.

## Proposed contract and gates

- Negotiate a capability in hello. Expose enabled, stale and cleanupPending
  booleans only. Under a process-wide lock transition active to off-pending in
  one checked durable preferences write before replying or waiting on Firebase.
  Reuse the existing subscription ID as the sole pending payload. Suppress delivery
  immediately, invalidate outstanding grants, clear stale and disable auto-init.
  Report persistence failure explicitly and retry persistence before claiming
  durability. Keep provider errors separate from access to the cleanup ID.
- Explicit retry returns the same pending ID across restarts. Never log it or
  copy it into web storage. Use the existing authenticated DELETE with encoded ID.
  Require exact 204 from the intended endpoint without redirects. The current
  request helper maps successful responses to data and loses status. Expose
  status through a scoped adapter before implementing acknowledgement.
  On timeout, 404, auth failure, unexpected response or lost acknowledgement,
  reread local state and keep unresolved cleanup visible. Never infer success
  from sign-in, sign-out, token deletion or absence of local consent.
- Acknowledge only a validated string equal to the current disabled pending ID
  under the same lock. Persist removal before success. Reject mismatches and
  active state. Block enrollment while pending, including legacy enablePush,
  token refresh and delayed pushEnabled. Require fresh explicit opt-in after
  resolution. Bind enable completion to a single-use native grant and fence
  concurrent registration through POST completion. Resolve orphan POSTs after
  response loss or process death before qualifying this flow.
- Coordinate Settings with the parent patch. Show “Off on this phone” and
  “Account cleanup unconfirmed” with an explicit retry even after restart.
  Allow sign-out. Older shells can stop locally but lose the ID on failure.
  Show retry unavailable on those versions. A legacy null cannot establish
  server cleanup. Older hosted pages suppress errors and cannot acknowledge,
  so gate rollout on compatible pages including cached clients.
- Obtain separate approval for an idempotent same-owner, same-session receipt
  for previously revoked IDs, preserving opaque wrong-scope failures, and a
  recovery path for expired sessions and unknown POST outcomes. Without that
  evidence pending can permanently block opt-in. Do not ship a timeout that
  discards the ID.

## Qualification

Use fake preferences and a mock bridge to exercise restart during SDK teardown,
failed writes, stale grants, concurrent refresh, delayed or duplicate acknowledgements,
lost DELETE replies, changed sessions, unexpected success statuses and mixed
versions. Verify no registration during pending and no sensitive payload in logs
or persisted retry state. Require offline JVM, debug build, lint and focused web
checks before integration. Physical notification suppression, provider teardown,
rotation and delivery acceptance remain separate release gates.
