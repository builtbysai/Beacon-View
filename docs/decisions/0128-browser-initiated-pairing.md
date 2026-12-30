# ADR 0128: Browser-initiated pairing handoff

Status: Implemented on the pairing branch. Independent review and release pending.

## Decision

Keep forward pairing_codes and its ten-minute default intact. Unlike forward
redemption, a signed-out camera has no household at creation. Use a separate
pending record. Bind it to the installation and a hash of a random tab proof.
Store a unique hash of the ten-character display code. Keep the private proof
out of links, telemetry and logs. The versioned QR carries only the public code
on the approved origin. Use a URL fragment and remove it before app startup.
Only the short display code may cross a same-tab login redirect.

## Transaction boundaries

- Create pending on explicit request. Default to five minutes. Accept only
  five, ten or fifteen minutes from server policy. Use database time. Under an
  installation lock, cancel prior live attempts before inserting a replacement.
- A signed-in, CSRF-checked household member with current pairing authority
  requests the pending code. Freeze the household, requester, source and name
  for this request. A second requester cannot replace them. Show the matching
  phrase and intended household on the camera for explicit local approval.
- Require the private proof to approve or reject. Lock the row and recheck
  expiry, installation, membership, ownership and source before consumption.
  Commit approval, stable device and source registration, credential hash and
  claimed state together. Reuse existing enrollment transaction logic. Reject
  an installation owned elsewhere. A retry must return the same device and
  recover a lost response only by reconstructing the same proof-bound grant.
  Require an unexpired attempt and a live matching credential and source.
  Rotation or revocation prevents recovery. The account can withdraw its own
  outstanding request. Closing the tab alone leaves the local decision pending
  until rejection or expiry.
- Rejected, cancelled and expired attempts cannot be claimed. Pairing expiry
  never revokes a paired device. Restrict status by principal, bound polling
  and creation, and purge stale attempts. Start in standby with audio off.
  Pairing alone never opens media.

## Acceptance before enabling

Use isolated PostgreSQL and two independent synthetic browser contexts.
Race approval with cancellation, regeneration and a competing household.
Verify one winner, rollback on credential failure, exact expiry, revoked roles,
wrong origin, copied code without proof, lost reply, restart and replay.
Assert zero capture before local action and denial after privacy or Stop.
Repeat forward pairing, source switching, #164 ICE and #165 reload checks.
Require independent review of the proof transport and retry protocol.

## Repeatable local browser check

Build the viewer from the revision under review. Use the existing backend
test database guard with an isolated, migrated PostgreSQL database on
`127.0.0.1` whose name ends in `_test`. This test **resets the fixture**.
Reserve loopback ports 3000 and 5173. From the backend directory, with
`TEST_DATABASE_URL` set to that fixture and `BEACON_CLAIM_BROWSER=1`, run
`pnpm exec vitest run test/browser-claims.browser.test.ts`. The default
uses local Playwright Chromium. Set `BEACON_TEST_ENGINE=firefox` for a
compatible Firefox installation. An existing matching browser executable
can be selected with `BEACON_TEST_EXECUTABLE`. No device permissions or
provider account are required.

The check exercises separate signed-out phone-size and signed-in desktop
contexts, a camera reload, QR fragment handling, matching values, local
approval and cookie isolation. It uses synthetic registration, intercepts
capture requests and limits page requests to the local viewer. It does
not qualify physical capture, actual QR scanning or external sign-in.

## Synthetic evidence

Chromium decoded the generated QR from a canvas stream and stopped the track
before confirmation. The earlier Firefox handoff exercised fragment delivery
without the scanner. Neither run qualifies physical autofocus, printed labels
or actual camera permissions. Physical scanning remains unverified.
