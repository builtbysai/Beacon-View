# ADR 0128: Browser-initiated pairing handoff

Status: Proposed. Implementation and release pending.

## Decision

Keep forward pairing_codes and its ten-minute default intact. Unlike forward
redemption, a signed-out camera has no household at creation. Use a separate
pending record. Bind it to the installation and a hash of a random tab proof.
Store a unique hash of the ten-character display code. Keep the private proof
out of links, telemetry and logs. The versioned QR carries only the public code
on the approved origin. Scrub the query before loading other resources.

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
  recover a lost response only through proof-bound credential rotation.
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
