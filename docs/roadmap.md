# Beacon View active roadmap

The verified web release as of December 31 is `3f4fccabbaf43257b2a2fac3e72ea34ddb101b43` (#213, main CI 53045937379). The API is `d1426ec7255b9bb1a66911a4fdd4333da5c74c96` (#212). Public version, entry checksum, privacy headers and readiness were verified; PostgreSQL and TURN containers remained unchanged. #211 and #213 simplified device setup and moved optional guidance into Settings. #212 shipped the additive credential-rotation API; signed Android alpha20 is held until intermittent first-frame/active-renewal acceptance is resolved. #198 installer update and uninstall were verified in the Windows lab and merged in source; public signed distribution is separate.

Earlier verified milestones:

- #184 added weekday, weekend and daily selections with explicit next-day
  summaries. Chromium exercised keyboard input and midnight at 320, 390,
  768 and 1280 pixels in both themes. #185 labels viewer admission accurately.
- #186 distinguishes a failed readiness check from an available Drive and
  preserves Stop. #187 cancels delayed recording requests on privacy, source
  change or removal. Synthetic tests cannot establish real offline access,
  quota or restore. Provider acceptance remains open.

- #175 restored Clips navigation and scroll history. #178 exposed platform
  packages directly. Synthetic Chromium checked landing and account downloads
  at 320, 390, 768 and 1280 pixels in light and dark, checksum focus return
  and missing manifests. This did not qualify native installer signing.
- #177 installed bounded in-progress backup checks and atomic post-success
  timestamps for both units. The timer fixtures and current service checks
  passed. Confirm persistent timestamps after the next scheduled daily and
  weekly completions. No backup or test notification was triggered.
- #179 exposed scan and manual entry directly. Synthetic QR pairing passed
  in isolated Chromium. #180 added a redacted report reader, #181 made
  recording and key retention terms visible, and #182 surfaced recovery steps.
  No real camera or personal clip was used.

Physical device qualification (#21) still needs direct and forced relay video,
Listen/Talk teardown, older phone latency and actual push delivery. Keep #152
model-enabled Android builds gated by ADR 0127. Historical alpha19 Pixel/emulator
evidence covers live view, PiP, snapshots, pause and push. See [development
status](development-status.md) and [feature notes](feature-notes.md). All milestones
use owned equipment and existing capacity with zero incremental service fees.
Each row ends with its release gate.

## P0 — Get the right picture

- **Passwordless web sign-in.** Opt-in WebAuthn with existing Google/password fallback (ADR [0131](decisions/0131-opt-in-web-passkeys.md)). Isolated PostgreSQL and Chromium virtual authenticator exercised single-use ceremonies, account/RP isolation, enrollment, reauthentication, revocation and password fallback. Keep `PASSKEYS_ENABLED=false` until secure-origin staging, recovery/security review and physical authenticator acceptance. Future browser autofill (Conditional UI) requires username webauthn autocomplete, an abortable conditional WebAuthn request, backend capability gating and legacy fallback. Require explicit enrollment consent and physical verification on native devices before rollout. Android/desktop native integration and recovery codes follow separately. No paid provider.
- **Pair a signed-out browser.** Released in #166
  ([ADR 0128](decisions/0128-browser-initiated-pairing.md)). Separate Chromium
  sessions matched, confirmed locally and reloaded on synthetic PostgreSQL.
  A generated canvas exercised QR decoding and track teardown. Firefox tested
  the link handoff. Real scanning, native acceptance and permanent hardware
  proof remain open. Downloads and Add a device have separate routes.
  Physical scan and native parity remain open.

- **Switch and recover.** Draft #156 at 4bd8083 includes #187 and separates
  signaling, ICE, receipt, decoding and video callback progress. 118 tests
  across eight viewer suites passed, with the final two suites rerun after
  lint cleanup. Chromium loopback measured 443 ms to the first synthetic
  picture and 230/150 ms for A → B → A. With a withheld media track or
  relay-only policy and no candidates the viewer did not claim Live and
  retired the peer. A failed transport initially hid Stream details when
  statistics were absent. The new pre-media menu passed that negative case.
  Keep the Windows no-frame incident open. No physical or WAN result inferred.
  Require current-stream frame presentation on A → B → A, late callbacks,
  bounded black-screen recovery, no retry after Stop, privacy or sleep, and
  immediate Listen/Talk teardown on revocation. Reproduce household errors with
  authorized and denied fixtures. Block on stale media or authorization leaks.
- **Physical viewer (#21).** On authorized webcams and older Android phones,
  compare direct and forced TURN joins, foreground/background and reconnects.
  Record build, hardware, network, median/p95 glass-to-glass and first displayed
  frame delay, drops, CPU and bandwidth. Require privacy and audio acceptance
  within existing relay capacity before release.

## P1 — Everyday monitoring

- **Eco and wall.** Draft #153 adds opt-in luma sampling and thermal pause.
  Measure actual sensor rate, power, heat, missed events and wake delay on older
  phones across idle, configured event, viewer and cooldown. Require visible
  capture, safe severe shutdown and clip finalization. Gate low-resolution wall
  tiles and selected-camera promotion on measured gains and bounded fan-out.
- **Clip recovery.** Existing BCLIP1 and owner Drive need owner staging sign-in
  and explicit consent. Test bounded encrypted retry across restart, quota,
  revocation and lost acknowledgement. Require one upload, truthful failures,
  fresh-device restore, seek, byte-identical export and wrong-key/account denial.
  Gate pre-event buffering on visible opt-in, retention limits and privacy approval.
- **Smart alerts.** Extend zones, cooldown, quiet hours and ADRs 0075/0127.
  Test licensed local person, car, bicycle, dog and cat labels with confidence,
  excluded zones, grouped repeats and selected triggers. Require measured false
  alerts, thermal limits and unlabeled fallback. Packages need separate evidence.
- **Diagnostics.** Draft #155 offers local debug timing. Gate Android crash and
  performance providers on redaction, separate consent and verified free usage.
  Verify push sender migration by receipt. Billing alerts cannot cap costs.

## P2 — Household infrastructure

- **Bosch bridge.** Draft #154 validates synthetic endpoints only. Identify model
  and firmware, test ONVIF T and legacy S with RTSP on simulator then hardware.
  Require visible source indicator, immediate privacy stop, authorized private
  endpoint, protected credentials, licensed codecs, explicit unsupported streams,
  revocation and no discovery, proxy or unintended relay. Approve household-local
  hosting and authorization under ADR 0076 before pairing or substream selection.
- **Offline viewing and hub.** Design expiring local trust on owned PC/NAS.
  Disconnect WAN, stop locally, revoke and reconnect. Require previously approved
  devices only, no grant replay, encrypted opt-in clips, quota, deletion, recovery
  and truthful local/cloud status in existing groups and timeline. Review identity
  and storage before enabling access. Keep public ports closed.

## P3 — Act on events

- **Activity (#20).** Camera and clip links already exist. Timeout recovery and
  its explanation shipped in #158 and #159. #162 added independent Activity paging
  by timestamp and ID. Isolated tests covered concurrent inserts, tied timestamps,
  revoked camera grants and expired clip links. Keep household Activity restricted
  to owners and admins. Verify retention and combined navigation after access
  changes before closing the issue.
- **Health.** Extend battery, thermal and offline alerts. Simulate frozen frames,
  obstruction and unstable charging. Require unknown state and confirmed recovery.
- **Temporary shares.** Reuse grants. Require expiry during viewing and reconnect
  denial without persistent renewal. Anonymous links use the stored deadline
  for each signaling peer. Revocation retains the periodic authorization check.
  Release gate for root qualification with generated media: confirm guest video,
  listening and talk stop at expiry, including across network loss and reconnect,
  while an independent viewer continues. Verify direct and TURN paths. Backend
  peer teardown alone cannot demonstrate media cessation.
- **Doorbell.** Add a visible authorized ring action using existing two-way media.
  Verify deduplication and access denial before adding owned local chimes.
- **Baby and pet.** Test audio-first power and disconnect alerts. Gate opt-in local
  sound thresholds on false alerts, no saved audio, speech analysis or health claims.
- **Automation.** Allow minimal opt-in metadata to named local Home Assistant
  targets only. Test target restrictions, revocation and outages.
- **Camera handoff.** Offer time and zone links between adjacent cameras. Require
  independent grants and revocation checks. Avoid identity tracking.
- **Driving research.** Evaluate lawful visible parked events and power loss.
  Heat and privacy approval gate capture. Loop recording stays deferred.

For #20 require sanitized structured
device and camera changes, permission-aware pagination and retention checks.

## Release gates

Record repository SHA, built artifact, hosted revision and installed version
separately. Repeat Listen/Talk teardown on freshly signed installs. Audit the
chosen release lockfile and reassess prior moderate advisories before release.
Resolve security findings through review and keep audit enforcement active.

Exclude ads, subscriptions, customer media for AI training, iOS hosting, paid
drivers and paid infrastructure. Kubernetes, Kafka, microservices and an SFU
each require a separate architecture decision.

Follow [testing policy](testing-policy.md), [readiness](pre-deployment-readiness.md)
and [release procedure](release-procedure.md). Require independent review, green
checks, secret scan, backup, rollback tags, live patch reconciliation, readiness,
version and push checks. Verify signed fresh installs. Sensitive changes require
opt-in. Defer paid services, external AI, biometric processing, hidden capture and
cloud media beyond owner Drive Standard. Account export, support, native wall
playback and new infrastructure need separate review.

## Open: needs the owner or a device

| Item                                                        | What is needed                                                                                                                                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Physical acceptance on a phone (N1, N2)                     | Complete issue #21 after fresh signing/install; retain the partial September/October evidence and record the remaining real-device/network checks.       |
| Chromecast (ADR 0097, [guide](google-cast-registration.md)) | The receiver is registered (`E850DDA7`, unpublished). Register a test device by serial, prove playback and revocation, then publish.                     |
| Windows code-signing certificate and Mac notarization       | View desktop Authenticode/notarization remain separate owner/account decisions; Remote's self-signed certificate does not solve View distribution trust. |
| Google Play (see [android-release.md](android-release.md))  | Account identity review and phone verification, an upload key, then store listing and data safety.                                                       |
| Legal and trust copy (N7)                                   | Owner and reviewer approve the [drafts](legal/) and name the operator, contact, region and retention.                                                    |
| Domain and sender identity (N4)                             | Owner decision; plan TLS, OAuth, Android app-links and rollback before any DNS change.                                                                   |
| Accessibility pass (N8)                                     | Automated axe check is clean on 120 states; still needed: keyboard, screen reader and reduced-motion check on real browsers/devices.                     |
| Capacity limits (N9)                                        | Measure older-device decode, CPU, heat, battery and bandwidth; record safe viewer limits.                                                                |
| MFA and passkeys                                            | Approved in principle; needs the recovery decision (can a passkey be the only credential) first.                                                         |
| GitHub review rule                                          | `main` requires a pull request and green `validate` and `secrets` checks; verified at review, with no second reviewer required.                          |
