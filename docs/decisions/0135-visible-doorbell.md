# 0135: A visible Ring button on a spare phone

Proposed for P3 Doorbell review ([roadmap](../roadmap.md), P3).
Design only. Assume one owner, one paired phone and an online owner dashboard.
First prove a deliberate press can reach that dashboard once without opening
media. Use existing hosting and signaling only. No new spend or delivery promise.

## What the repository supports

Paths below are relative to apps/backend/src, apps/web-viewer/src and the native
Android com/beaconsecureview/camera package respectively. These are source
observations, not release or physical qualification evidence.

- Backend camera-use-case.ts and web camera-use-case.ts (ADR 0084) implement
  a Door preset. Android selects high sensitivity, 30 s cooldown, motion alerts
  and clips on. Browser setup defaults to standby with sound. Neither grants
  ring authority. Do not select this preset as a side effect of setup.
- ADRs 0034 and 0128 describe Android link redemption and browser handoff
  (postgres-pairing-repository.ts). A code or QR starts enrollment. Even a
  paired source lacks a separate ring grant. Use signaling.ts for the current
  producer binding, never a public link or a viewer command.
- Android scene changes use postgres-motion-repository.ts (ADRs 0014, 0019,
  0023, 0025). Reuse serialized authorization checks, not motion confidence,
  schedules, history or clip triggers. Motion cannot prove a press.
- notification-types.ts has motion, offline, recovered, security and health.
  NotificationSettings.tsx and postgres-notification-repository.ts support
  personal manager choices (ADRs 0055, 0101). Motion snooze is motion-only.
  MotionEventList.tsx merges motion and restricted household Activity (ADRs
  0057, 0124 and roadmap #162). Neither feed supplies an expiring ring.
- BrowserCameraMode.tsx can release capture in standby and reacquire on view.
  A sleeping or suspended tab cannot promise input. Native CameraModeUi.kt
  is distinct from the Android hosted viewer (ADR 0121). CameraMediaSource.kt
  starts video even without viewers and gates audio separately. Background
  operation does not imply a tappable screen. Neither path qualifies as a
  sensor-off door station without isolation from normal live requests.

## Proposed interaction

Owner chooses **Allow Ring** for this paired source (default off), then locally
enters a restricted, foreground, sensor-off screen. Require owner authentication
to exit into controls. Keep local Stop and privacy immediately accessible.
Block entry while sharing, detecting, recording or acquiring tracks. Reject
ordinary remote starts while armed. No wake lock, polling loop or hidden
service. Disable on lock, dimmed low-power mode, thermal restriction, loss of
focus or connectivity. Require local re-entry after interruption.

Show one large accessible **Ring** button and ?Camera and microphone off?.
Only a deliberate local activation sends. No motion, remote trigger, timer,
long-press repeat or background shortcut. Show ?Sending?, then ?Request
received? on server acceptance, ?Please wait? during cooldown, ?Unavailable?
offline or ?Couldn?t confirm? on timeout. Never reveal occupancy, names,
identifiers, access rights, delivery or whether anyone answered.

Owner chooses **Doorbell alerts** per source in Notifications, off by default.
Explain ?Only while Beacon is open?. Use one silent in-app card on the owner's
active visible dashboard, with a friendly camera label, **Review** and
**Dismiss**. Respect personal Quiet Hours at acceptance and display (local
time zone, inclusive start, exclusive end, overnight and repeated minutes,
invalid policy suppresses). Discard muted presses. Motion snooze, Home/Away
motion rules and source motion quiet hours do not control this choice. No
push, email, sound, quiet override, catch-up or permission prompt.

Review checks current access and shows a media-free prompt. Dismiss clears
it. **Answer** requires separate live authorization and a fresh visible local
**Allow video** confirmation before starting video only. Decline or timeout
leaves sensors off. No automatic live link, preset audio, retry or recording.
**Listen** requires separate local microphone opt-in and permission before
sending camera sound. **Talk** requires explicit viewer action, microphone
permission and the exact connection's exclusive grant (signaling.ts,
push-to-talk.ts, ADRs 0015?0016). Show local capture indicators and talk cues.
Keep independent stop controls. Busy, unsupported or denied stays off.
End, privacy, Stop, permission loss, revoke, hide, source change or disconnect
invalidate pending work and tear down the door session and tracks immediately
on detection. Never restore consent on reconnect. Require bounded session
liveness and fail closed on lost contact before enabling media.

## Proposed contract and limits

- Owner-only authenticated, CSRF-protected approval binds household, device,
  exact source, current credential generation and **ring creation only**.
  Pairing, preset, presence and possession of a code are insufficient.
  Rotation, replacement, removal or disable invalidates approval. No guest,
  viewer or admin send/read/answer rights from this feature.
- On an eligible authenticated producer connection issue a single-use random
  challenge valid for 60 seconds by server clock. Refresh on demand before
  enabling the button. Send only the challenge and a fresh random press nonce
  on that same connection. Reject unknown fields, caller-selected targets,
  stale sockets and expired proofs. Never queue offline. Allow one identical
  retry within five seconds on that socket after a lost acknowledgement.
- Serialize by device as in ADR 0019. Recheck current socket, credential,
  source, owner grant, privacy off and armed state under lock. Bind challenge
  consumption to the nonce and outcome atomically. An exact authorized retry
  returns the original outcome without another card or extended lifetime.
  Reject altered reuse. Consume suppressed attempts too. Limit new presses
  to one per 30 seconds per source and five per rolling minute per household.
  Bound challenge requests and malformed traffic before storage. Fail closed
  on unavailable limits. A compromised client can simulate taps.
- Use server acceptance time. Expire at 30 seconds, including pending answers.
  Recheck eligibility before dispatch and claim. First authorized owner claim
  wins atomically, clears sibling cards and grants no media rights. Recheck
  again at media admission. Cancel on restriction or producer loss. Never
  replay on refresh or reconnect. Drop uncertain state after restart and
  invalidate old challenges. Keep cooldowns across restart in existing
  PostgreSQL infrastructure if later approved.
- Keep only internal scope references, hashed proofs, timing, outcome and
  claim state. Purge by 60 seconds after issuance or acceptance, whichever
  is later. Keep aggregate rate counters only through their window. Clear
  on deletion. No saved Activity, audit copies of presses, thumbnails,
  clips, media uploads or persistent recording. Preserve existing independent
  access audits. Exclude identifiers and proofs from UI, URLs, logs,
  analytics and external payloads. Use authenticated connection context and
  ephemeral internal correlation only.

## Approval gates and future acceptance

Each row requires separate approval and evidence before advancing. Start with
an isolated synthetic fixture. No checks below are claimed here.

| Gate                | Smallest meaningful check and required result                                                                                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Screen              | Review phone-size static states, keyboard and screen reader activation, accidental taps, protected exit, Stop and privacy. No send, sensor request or exposed settings.                                                                                                                                                                          |
| Authorization       | Extend camera-pairing-permissions.integration.test.ts and signaling-authorization.test.ts scenarios against isolated storage. Deny copied code, wrong household, guest, viewer, replaced socket, revoked credential and privacy racing admission. No card or existence leak.                                                                     |
| Delivery            | Race double taps, concurrent writers, lost reply, changed nonce, restart and exact expiry with controlled time. Verify one outcome, cooldown and household boundaries, no offline replay and timely purge. Adapt notification.integration.test.ts cases for opt-out, overnight quiet hours, duplicate tabs and revocation before display.        |
| Answer              | Exercise competing answers, expired review, local refusal, denied mic, busy lock, late grants, Stop, privacy and revoke during negotiation and live use. Verify track release, no resumed audio and no clip. Reuse signaling.integration.test.ts and BrowserCameraMode.test.tsx workflows.                                                       |
| Phone qualification | Separately qualify attended browser and native Android on owned older phones. Check sleep, battery saver, heat, network loss, visible indicators, speaker routing and echo. Block unsupported combinations. No unattended or lock-screen claim.                                                                                                  |
| Hardware            | Only after deduplication and denial pass, separately approve an owned Bosch or Ring model with documented permitted local press access, revocable source binding, replay protection, outage behavior and zero incremental cost. Require physical qualification before support. Assume no vendor API, subscription, cloud login, bridge or chime. |

Owner review must accept foreground-only reach, the alert defaults and short
lifetimes before implementation. Public placement also needs verified device
containment and local privacy review. A full-screen button alone cannot secure
an unlocked phone.

## Follow-on usefulness after the foreground trial

The first milestone is deliberately limited; a doorbell that only reaches an open dashboard is not a complete consumer feature. Once the existing alert transport has been qualified end-to-end on owned devices, separately review opt-in Doorbell push (default off, independent of motion/email, quiet hours honored, no guest delivery). Use the existing no-cost FCM infrastructure only if actual usage stays within approved limits. A push payload must not include media, credentials, access grants, or sensitive source details; opening it must recheck current authorization and expiry. No automatic media start. Offline, delayed, duplicate, denied and expired deliveries must have truthful states.

A short opt-in owner-only event history may be useful for missed rings, but it is a separate retention/privacy decision. No audio or video saved by default. Keep the first milestone ephemeral until the owner accepts a specific history policy and physical delivery has passed.
