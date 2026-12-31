# Beacon View active roadmap

The owner alpha API and web viewer shipped from
`c9fcaa45001587a90d6fcc204d51f661e1fa5c68` (#169–171, main CI 52876317977).
The live marker, symlink and runtime image IDs matched the qualified build.
Readiness returned 200, the shell and public version referenced
`assets/index-BGIWGhYO.js` and the downloaded script matched the image hash.
Signed-out account requests returned 401 and missing-origin pairing returned 403. Schema verification passed without migrations. API and web rollback
images are pinned. PostgreSQL and TURN stayed running. No physical capture.
The prior #168 rollout was web-only. #166 introduced browser pairing and 0042.
The #160 synthetic Chromium run verified A to B to A, privacy disconnect and resume.

Physical device qualification (#21) still needs direct and forced relay video,
Listen/Talk teardown, older phone latency and actual push delivery. Keep #152
model-enabled Android builds gated by ADR 0127. Historical alpha19 Pixel/emulator
evidence covers live view, PiP, snapshots, pause and push. See [development
status](development-status.md) and [feature notes](feature-notes.md). All milestones
use owned equipment and existing capacity with zero incremental service fees.
Each row ends with its release gate.

## P0 — Get the right picture

- **Pair a signed-out browser.** Released in #166
  ([ADR 0128](decisions/0128-browser-initiated-pairing.md)). Separate Chromium
  sessions matched, confirmed locally and reloaded on synthetic PostgreSQL.
  A generated canvas exercised QR decoding and track teardown. Firefox tested
  the link handoff. Real scanning, native acceptance and permanent hardware
  proof remain open. Finish separating Add a device from Downloads and verify
  mobile and desktop layouts before shipping the next setup changes.

- **Switch and recover.** Draft #156 at 4817c9f passed applicable checks in run 52555669203. Synthetic Chromium completed six local switches in 99–217 ms.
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
  denial without persistent renewal.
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
