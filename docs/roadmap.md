# Beacon View active roadmap

## Approved requirements awaiting implementation and qualification

Hans approved these opportunities January 1, 2027 at 15:45 ET. The deletion and offline outbox work is in progress; the items below are not release claims.

- **P0 · Reliable clip deletion.** Immediately deny playback and revoke shares. Remove video, thumbnails and associated keys. Inject crashes and lost responses at every boundary and verify retries converge without touching unrelated files. Keep uncertain uploads inaccessible and visibly unresolved across restarts. Audit actor, time and outcome without secrets or media.
- **P0 · Offline evidence and event outbox.** Require opt-in and visible authorized capture. Persist encrypted pending work across restart, enforce storage and age limits, and surface expiry or eviction. Reauthorize before replay, deduplicate retries and show pending until acknowledged. Verify privacy stops capture immediately, with no automatic hidden recording or cloud AI.
- **P1 · Alert filtering and private previews.** Offer optional on-device person, vehicle and pet filters and separately opt-in private thumbnail push. Hide previews on locked screens by default. Verify no biometric identification or third-party media transfer. Measure missed and false alerts, battery and heat on older phones before enabling supported configurations.
- **P1 · Household presence.** Default remote sensing off. Require individual opt-in to local home Wi-Fi or privacy-preserving geofencing without location history. Arm automatically only when every participating member is confidently away and at least one participates. Test offline, unknown and timed-out signals as unknown, never absent. Manual controls and privacy take precedence.
- **P2 · Guest self-setup.** Place a discreet nontracking setup link at the natural end of guest and clip pages. Verify uninterrupted viewing without signup, popups, tracking parameters or disclosure of guest or clip tokens.

## Approved follow-on opportunities

- **QR doorbell (January 1, 2027).** V1: a printable reusable or expiring ring-only QR, distinct from camera pairing and guest grants. Browser ring, delivery text/preset reply, missed-visitor inbox, explicit household responders and opt-in alerts. Scanning alone requests no permissions. No occupancy, personal contact, camera access, tracking, ads or signup; copied codes are not proof of proximity. Rate-limit, deduplicate, revoke and expire each short-lived call. V2: explicit attended voice/video with relay privacy, mutual hang-up and scoped session teardown. V3: optional short encrypted voice/video notes, clear send consent, bounded retention, verified deletion and free-tier capacity qualification. Do not auto-record or expose provider credentials.
- **Beacon Appliance (January 1, 2027).** Research and roadmap approved; deliver a non-reset dedicated-phone experience first. Simplified Camera Mode with one visible status/pause/exit view, health checks, Eco, recoverable encrypted offline evidence and tested reconnect. An optional factory-reset managed-device variant can follow with signed QR provisioning, explicit owner consent, scoped device credential, kiosk allowlist, offline owner exit and recoverable deprovisioning. Keep camera activity visible; do not bypass platform or lock-screen restrictions, trap the owner, auto-wipe, or hide recording. Default automatic capture after reboot remains off. Test reboot/update/first unlock, Wi-Fi and power interruption, temperature, battery, local pause, revocation and safe exit on supported owned phones for a week; no claim of power-on from a dead battery. No separate ROM, paid management service or hardware sales until qualified.

- **Beacon Integrations (January 1, 2027).** Approved after deletion integrity and offline reliability. Start with a disabled-by-default, read-only, device-scoped health API, then a local Home Assistant integration, then MCP using the same authorization boundary. Add event scopes only with separate consent. No media, camera activation, occupancy by default, or broad grants. Expiring credentials, current permissions, revocation and privacy-safe activity logs are mandatory. See [integration privacy design](integrations-privacy.md) for scope and qualification gates.

## Production snapshot - January 1, 2027, 16:16 ET

- **Live web** #276 at `89904cdcb3cedb57182b6e251d634e9bee0a23ff`. Exact main CI 53187436884 passed; deployment marker, public asset checksums, View/Remote readiness, View health, rollback image and unchanged API/PostgreSQL/TURN/backup timers verified. Per-camera desktop shortcut uses an authenticated web link, not a native installer update.
- **Live API** #226 at `951796207326a86b2066ce3643dcb11cd1864524` remains the scoped granular email preferences backport. The full API on main has separate release gates.
- **Public downloads** remain Android alpha19 (universal APK, 62,607,953 bytes) and desktop 0.4.1. Draft #241 measured opt-in ARM64-only debug packaging (33,688,850 vs 69,489,274 bytes universal, 51.52% smaller). Default and release packaging unchanged; no signed release or physical upgrade acceptance. Hold alpha20 for first-frame and active credential renewal acceptance.
- **Backups:** daily post-success marker confirmed January 1. Weekly marker remains unverified until the first scheduled completion after deploying the marker change.

## Windows View package review (offline only)

The local installer-cleanup VM fixture for 0.4.1 x64 carries a different feed host from this checkout. Verify the release configuration before reuse.
The fixture's 111,921,943-byte EXE matched both SHA-512 entries and size in
local `latest.yml`. SHA-256 was
`2b8b4139498d6f20bb78db09d1b3b36071493b883c6998b98b0a1953a847214b`.
Its separate blockmap is 118,586 bytes. Public manifest parity, feed
authentication and Windows publisher trust remain unverified.

The embedded non-solid 7z occupies 111,372,266 bytes. All 76 extracted files
matched `win-unpacked` by path and SHA-256 (388,182,667 logical bytes before
installer-created files, disk allocation, user data or updater cache).
Selected unpacked / packed bytes from the archive listing follow.

| Component        |    Unpacked |     Packed |
| ---------------- | ----------: | ---------: |
| Beacon.exe       | 246,588,928 | 72,370,295 |
| Chromium locales |  50,643,459 |  8,964,238 |
| resources.pak    |  12,436,085 | 12,320,203 |
| dxcompiler.dll   |  25,745,408 |  6,457,851 |
| Chromium notices |  20,477,229 |    570,698 |
| app.asar         |   2,272,069 |    368,859 |
| default_app.asar |     110,862 |     82,965 |

The shell loads the hosted viewer. ASAR groups files and supports integrity
checks. Dependencies account for 2,102,175 bytes inside it. Audit the Electron
sample archive against clean builder output first. Keep it pending proof of
non-use and license review. Preserve notices, updater, graphics fallback,
codecs, locales including RTL, permission resources and all fuses.

### Offline compression experiment

From the same unpacked directory, run cached electron-winstaller vendor
7-Zip x64 16.04 with its matching DLL in scratch space. Run
`7z a -mx=9 -md=1m -ms=off -mtc=off -mtm=off -mta=off <absolute-output.7z> .`
then repeat with a fresh output and only `-md=4m` changed. Both passed
`7z t` with identical file sizes and CRCs. These are unsigned payloads only.
Builder 26.15.3's differential NSIS path forces normal compression, non-solid
and a 1 MiB dictionary (normal already maps to level 9 here). Maximum alone
offers no new setting. The original uses BCJ2 and LZMA2 with a 1 MiB dictionary.

The matched baseline was 114,432,027 bytes and the candidate 110,423,414,
saving 4,008,613 (3.50%). The baseline exceeded the original by 3,059,761.
The candidate beat the original by only 948,852. Encoder parity is unproven.
Using cached builder buildBlockMap (gzip, separate output), sum target chunk
sizes whose checksums are absent from the source. Original payload to baseline
required 111,530,598 unmatched bytes and to candidate 107,591,135. Repacking
alone disrupts reuse. The same tool reproduced the local installer blockmap
byte-for-byte. The separate local QA 0.4.2 x64 EXE (111,922,027 bytes) had
847,088 unmatched bytes against 0.4.1. These estimates exclude request
overhead and full-download fallback.

Keep defaults. Before approval, reproduce with the release encoder across
adjacent versions on x64 and ARM64. Compare full NSIS and differential
transfers, extraction time and peak memory. Installed files are identical,
so expect no direct cold-start gain. Measure cold launch to offline shell
separately from hosted viewer readiness in isolated QA. No launch or install
here. Require owner-approved signed upgrade and rollback proof for session
and pairing continuity, protocol and file handoff, tray and offline behavior.
Preserve productName and appId. Rebuild blockmaps and manifest bytes
and SHA-256 from final artifacts, verify signed Ed25519 feed and installer
SHA-512 per ADR 0110, test tamper rejection and publish artifacts before
signed feeds and manifest last. Authenticode remains a separate approval.

## Live web changes

- #229 introduced the product landing page, #230 updated public editorial pages and #231 simplified authentication and downloads.
- #232 refined hover previews. #233 refreshed camera inventory on foreground return and cleaned up scope and picture-in-picture state. #234 reduced initial compressed JS/CSS transfer by 20.5% in a local synthetic five-run cold-browser comparison.
- #237 added keyboard operation and focus handling for the Activity modal. #243 corrected camera status and last-seen presentation. #244 improved clip share expiry and ambiguous-request recovery. #245 restored mobile drawer focus and navigation offsets. #246 handled missing and malformed clip dates. #248 made Activity timestamp and merged-feed pagination robust.
- #250 simplified connection details and validated partial diagnostic payloads, report contents and stale check resets. #251 finds the explicitly requested older Activity clip across bounded pages and preserves stars. #252 verifies Drive callback and disconnect states against authenticated status. Synthetic local Chromium exercised these flows at 320, 390 and 1280 px in light and dark; this does not establish physical media, Drive, or native delivery.

- #254 restored explicit Back/Forward/reload scroll offsets without overriding new user input. #255 consolidated recording Drive readiness, fenced stale popup responses and preserved explicit Record/Stop. #256 updates last-seen age even when offline and no health telemetry exists. #257 keeps keyboard-focused viewer controls visible beyond the idle timeout and preserves pointer auto-hide. Exact scoped CI and synthetic light/dark Chromium layout checks passed. No real media, actual Drive or physical device acceptance.

- #259 retained keyboard focus on playback retry and cancellation. #260 rejects equal or incomplete quiet hours locally and saves a corrected overnight window; #261 fences stale permission probes and stops their tracks; #262 simplifies browser camera setup and retains explicit capture choice, 44px input/action sizing and stable scroll behavior. Independent synthetic Chrome tests exercised both permission outcomes at narrow/mobile and desktop widths in both themes. None establishes actual media or provider behavior.

## Open decisions and acceptance

- **Notification cleanup:** #249 is a draft, not deployed. A missing or wrong-session response does not confirm cleanup. See [receipt proposal](decisions/0134-notification-cleanup-receipt-proposal.md) and [Android cleanup design](android-alert-cleanup.md). Require scoped idempotent confirmation, session recovery and native callback fencing; no automatic re-enrollment. No new backend contract or provider behavior has been qualified.
- **Android long screenshots:** [scroll capture review](android-scroll-capture-review.md). Ordinary mobile document extents matched synthetic Chromium capture heights; Android Capture more and stitching need device acceptance. Desktop Settings uses a bounded workspace. Back/Forward offsets and reload restoration were corrected in #254; physical Capture more remains unverified.
- **Passkey autofill:** #247 is design only; reserve existing manual sign-in capacity atomically and fence stale conditional requests. Do not change verification budget or enable the production flag before separate recovery/security and physical authenticator checks.

## Earlier qualified work

#211 and #213 simplified device setup and moved optional guidance into Settings. #212 shipped the additive credential-rotation API. #198 installer update and uninstall were verified in the Windows lab and merged in source. Public signed distribution remains separate.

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

- **Passwordless web sign-in.** #214 merged in source. Production flag off. No native passkeys. Opt-in WebAuthn with existing Google/password fallback (ADR [0131](decisions/0131-opt-in-web-passkeys.md)). Isolated PostgreSQL and Chromium virtual authenticator exercised single-use ceremonies, account/RP isolation, enrollment, reauthentication, revocation and password fallback. Keep `PASSKEYS_ENABLED=false` until secure-origin staging, recovery/security review and physical authenticator acceptance. Future browser autofill (Conditional UI) requires username webauthn autocomplete, an abortable conditional WebAuthn request, backend capability gating and legacy fallback. Require explicit enrollment consent and physical verification on native devices before rollout. Android/desktop native integration and recovery codes follow separately. No paid provider.
- **Pair a signed-out browser.** Released in #166
  ([ADR 0128](decisions/0128-browser-initiated-pairing.md)). Separate Chromium
  sessions matched, confirmed locally and reloaded on synthetic PostgreSQL.
  A generated canvas exercised QR decoding and track teardown. Firefox tested
  the link handoff. Real scanning, native acceptance and permanent hardware
  proof remain open. Downloads and Add a device have separate routes.

- **Switch and recover.** Draft #240 at `6fccc09812f975e55cbd0ca86917446051ef23d2` passed focused checks and a local synthetic A → B → A run. A local reconciliation against #261 preserved newer permission and keyboard fixes. Mock signaling/transport with generated canvas measured 124/32/16 ms attachment-to-frame callback, and a zero-frame replacement timed out at 15.015 s without reporting Live. A separate loopback ICE harness timed out; exact pinned-toolchain and real-device direct/relay qualification remain open. Checks covered stale callbacks and the zero-frame deadline. The Windows/Android no-frame issue still requires physical signoff.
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

- **Android Quick Settings.** Local review candidate only. Add through the system picker and tap to open the authenticated Cameras list after unlock. Skip camera use or pending resume. Verify lock, task restoration and account changes on device before release. Defer favorite or wall selection until scoped to the current authorized account. Widgets remain exploratory.
- **Desktop dock.** Plan collapsible favorites and status using the existing tray and PiP sessions without duplicate peers.
- **TV wall.** Extend Cast/TV plans with explicit, authorized camera rotation. Stop on lock, lost access or unattended display.
- **NFC shortcut.** Plan a same-origin camera link requiring normal sign-in and authorization on every open. Exclude tokens and permanent grants. Require explicit user action before writing a tag.

- **Eco and wall.** Combined draft #238 at `df1afa50c4aa6ea9c22170dbfe6550cb5f16a41b` integrates Eco and readiness. Original drafts #193 and #235 remain. JVM checks and lint passed offline. Synthetic Android validation used local fake previews with networking deliberately offline. Privacy stopped both fake cameras and resuming required explicit action. No microphone was used. Menu contrast and truthful capture status fixes passed CI; a local readiness color candidate improved static text contrast, while rendered visual acceptance remains open. Remote operation, heat and savings remain unverified.
  Measure actual sensor rate, power, heat, missed events and wake delay on older
  phones across idle, configured event, viewer and cooldown. Require visible
  capture, safe severe shutdown and clip finalization. Gate low-resolution wall
  tiles and selected-camera promotion on measured gains and bounded fan-out.
- **Clip recovery.** Combined draft #236 covers encrypted retry and removal with mocked PostgreSQL and Drive. It supersedes #195 and #203, both still open. Verify real Drive cleanup after a write succeeds before its ID is saved. Existing BCLIP1 and owner Drive need owner staging sign-in
  and explicit consent. Test bounded encrypted retry across restart, quota,
  revocation and lost acknowledgement. Require one upload, truthful failures,
  fresh-device restore, seek, byte-identical export and wrong-key/account denial.
  Gate pre-event buffering on visible opt-in, retention limits and privacy approval.
- **Smart alerts.** Extend zones, cooldown and existing quiet-hours preferences under ADRs 0075/0127. Allow failures through quiet hours only when explicitly selected.
  Test licensed local person, car, bicycle, dog and cat labels with confidence,
  excluded zones, grouped repeats and selected triggers. Require measured false
  alerts, thermal limits and unlabeled fallback. Packages need separate evidence.
- **Diagnostics.** Draft #155 offers local debug timing. Gate Android crash and
  performance providers on redaction, separate consent and verified free usage.
  Verify push sender migration by receipt. Billing alerts cannot cap costs.

## P2 — Household infrastructure

- **Bosch bridge.** Draft #154 documents ONVIF simulator authentication limitations. Keep the local RTSP bridge private. Identify model
  and firmware, test ONVIF T and legacy S with RTSP on simulator then hardware.
  Require visible source indicator, immediate privacy stop, authorized private
  endpoint, protected credentials, licensed codecs, explicit unsupported streams,
  revocation and no discovery, proxy or unintended relay. Approve household-local
  hosting and authorization under ADR 0076 before pairing or substream selection.
- **Offline viewing and hub.** Local network mode follows the ONVIF/RTSP plan and requires independent local authorization without bypassing cloud controls. Design expiring local trust on owned PC/NAS. The expanded [offline acceptance and trust proposal](decisions/0076-onvif-ip-camera-protocol-and-threat-model.md#p2-offline-acceptance-gaps) is design-only; no local issuer, enrollment or camera bridge is released.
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
- **Health.** Plan a role-gated property summary showing only authorized stale/offline, battery, storage and connection data. Extend battery, thermal and offline alerts. Simulate frozen frames,
  obstruction and unstable charging. Require unknown state and confirmed recovery.
- **Temporary shares.** Draft #228 adds guest expiry and revocation. Local synthetic checks covered targeted revocation over direct and relay sessions. Verify legacy and native clients on physical devices. Require expiry during viewing and reconnect
  denial without persistent renewal.
- **Doorbell.** [ADR 0135](decisions/0135-visible-doorbell.md) proposes a visible, owner-enabled local ring button, stand-alone opt-in in-app alert and short expiry before separately qualified push/history. Video and audio require separate local consent; no media or recording on ring. Design only.
  Plan opt-in visitor View and Talk actions with verified identity and separate explicit consent for each. Verify deduplication and access denial before adding owned local chimes.
- **Baby and pet.** Require explicit overnight opt-in for audio-first baby monitoring, power checks and disconnect alarms. Make no reliability or health claims. Gate opt-in local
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

- Draft #217 requires explicit opt-in for smart sharing of screenshots and acceptance on an actual native device.
- #239 merged at `ae84a5a`; exact main CI 53112768414 passed. Test-only; no runtime change.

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
| MFA and passkeys                                            | Decide whether a passkey can be the only credential before enabling web sign-in with passkeys.                                                           |
| GitHub review rule                                          | `main` requires a pull request and green `validate` and `secrets` checks; verified at review, with no second reviewer required.                          |
