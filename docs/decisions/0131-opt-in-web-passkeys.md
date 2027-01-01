# 0131: Opt-in web passkeys

## Decision

Use WebAuthn with SimpleWebAuthn (MIT, pinned dependencies), without a separate identity provider or paid SMS/email authentication service. The existing account, Google, password and recovery flows remain available. Passkeys are distinct from camera/device bearer credentials. Start disabled via `PASSKEYS_ENABLED=false`; enable only after isolated secure-origin acceptance and rollout review. The web capability flag is opt-in; native Android and Electron shells do not display the passkey registration/sign-in prompts in this phase.

The relying party is the exact hostname from the validated configured `WEB_ORIGIN`, never a request header, parent domain, or wildcard. Production supports the canonical Beacon View or isolated staging hostname over HTTPS; local QA uses localhost. Credentials and ceremonies are RP-scoped even if a database is accidentally shared. Stage must still use an independent database and no production account or delivery credentials.

## Ceremonies and account data

- Each ceremony has a random opaque token (hash stored in PostgreSQL), a server-generated challenge, purpose, RP/origin, expiry, and account/session bindings for enrollment/reauthentication. The database atomically consumes each valid challenge before a signature check. An expired, mismatched, or replayed ceremony cannot authenticate. Rate limits, a bounded request body, and the existing credential sweep constrain the transient state.
- Require discoverable passkeys, authenticator user presence and user verification, with no identifying attestation requested. Verify exact origin, RP, signed challenge and the credential's canonical ID. Reject cross-origin iframe client data. The username-less sign-in must include the matching opaque user handle (the account UUID bytes, not an email).
- Store only the credential's public key, ID, RP, user reference, counter, backup/device type, transport hints, label and timestamps. No private key, biometric data, raw credential assertions or challenge tokens in logs. Enrollment requires a live, fresh, CSRF-protected existing account session; uniqueness is global, enrollment is capped and serialized per account, and revoked IDs cannot be overwritten. Counter advancement and revocation are conditional/atomic. Zero-counter synced passkeys remain valid after actual cryptographic verification.
- A successful sign-in uses Beacon's existing browser session issuance, audit and new-browser security notice. Reauthentication refreshes only the bound session. Add/remove notices follow the existing security-notice system; unfamiliar credentials must be removed explicitly, because a password reset alone does not revoke them. Existing password or linked Google recovery method is required; passkey-only accounts and recovery-code changes are excluded.
- The settings row lists only safe credential metadata; adding and removing require explicit actions. No automatic credential enrollment or conditional/autofill prompt is introduced. A user with an unsupported shell can manage existing credentials but must open Beacon in a supported web browser to create or use a passkey.

## Conditional browser UI (proposed, not implemented)

A discoverable passkey may eventually appear through the browser's username
autofill menu rather than requiring a prominent additional button. Keep
Google, password and explicit manual passkey sign-in. Only an eligible,
secure top-level web login with the existing capability enabled may request
conditional UI. Native shells and disabled capability make no such requests.
The user must explicitly select a credential; never enroll automatically.

The current sign-in options endpoint shares the same rate budget for manual
and passive requests. A canceled autofill request could consume the last
manual attempt. Before implementation, design and test an atomic reservation
for manual capacity within the existing total options ceiling. Do not enlarge
the existing verification budget, weaken challenges, or expose account or
credential existence. Reuse a still-valid unsubmitted challenge only where
the server contract and cancellation rules permit it. No repeated options
requests on focus, cancellation or timeout.

The pinned browser library awaits a support check before starting its shared
abort service. A stale conditional attempt may therefore resume after a
manual request has begun. The client must prove retirement before browser
access and again before verification, serialize competing ceremony starts,
and prevent stale or canceled promises from aborting a newer attempt.
Conditional cancellation should be silent; manual sign-in must remain
available and use the same server verification and user-verification rules.

Required proof: isolated deferred-response regressions at every asynchronous
boundary, cancellation on mode change/unmount/page exit/competing login,
reserved budget under concurrent requests and the last available option,
challenge expiry, no duplicate verification, disabled/native no requests,
and explicit selection/fallback with a local Chromium virtual authenticator.
Repeat on secure staging with a physical authenticator and recovery/security
review. The existing production feature flag stays false. This section is a
design constraint, not an activation or change to the current decision.

## Acceptance and rollout

Run the focused PostgreSQL persistence suite against a disposable `*_test` database, verify the generated additive migration, then build the backend and viewer and run `node scripts/Test-BeaconPasskeys.mjs` with `TEST_DATABASE_URL` pointing to a separate migrated loopback test database on a non-default port. The script serves actual local build assets and an actual backend, uses a Chrome virtual WebAuthn authenticator, blocks external page requests, exercises enrollment/sign-in/replay/reauth/revoke/password fallback and captures synthetic desktop/mobile screenshots. It never connects to production or sends email. Node 22 and a local Chromium browser are required. Use `BEACON_QA_EXECUTABLE` or `BEACON_QA_CHANNEL` if needed.

Release separately: exact staged runtime, isolated HTTPS RP and database, existing login regressions, and authorized physical authenticator acceptance when available. Keep production feature disabled until these gates and review are complete. Native OS credential integration and one-use recovery codes are follow-up work, not prerequisites for existing Google/password recovery. Do not claim passkey-only sign-in or a native credential provider is implemented.

References: [WebAuthn server guide](https://developers.google.com/identity/passkeys/developer-guides), [SimpleWebAuthn server](https://simplewebauthn.dev/docs/packages/server/), [browser](https://simplewebauthn.dev/docs/packages/browser/).
