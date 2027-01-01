# Proposed ADR 0134 — Confirming notification cleanup after a lost response

Design only for root review. Hold #249 and Android integration. Qualify the
same-session change separately before authorizing clients. Fresh-login recovery
needs its own decision. No new service, provider, schema or retention extension.

## Evidence and assumptions

Read against apps/backend/src unless indicated otherwise.

- session-auth.ts and postgres-session-repository.ts authenticate a hashed
  browser cookie against a live session and active, unexpired membership in its
  selected household. State changes additionally match CSRF header, cookie and
  session hash and check Origin when present. Login issues a new session even
  with a recognized browser cookie (seven-day sliding idle, thirty-day absolute).
  Replacing cookies does not necessarily end the previous session. Household
  switching can preserve session identity. Subscriptions belong to a user and
  session, independent of camera preferences and household admin privileges.
- notification-routes.ts validates a UUID after state-change auth on
  `DELETE /api/notification-subscriptions/:subscriptionId`. The store delegates
  to postgres-notification-repository.ts, which updates only a live matching
  triple. The route separately awaits audit before empty 204. A committed
  change followed by audit failure or response loss makes retry indistinguishable
  from a scope miss. Existing historical rows cannot attest to an audit event.
- POST checks configuration and rate limits, encrypts provider material and
  transactionally retires active matches by provider fingerprint (even across
  accounts) OR user + installation + channel, then inserts a new UUID. Audit
  and response follow the write. Invalid delivery can also retire the row.
  A lost POST reply may leave a live registration without a known ID.
- account-routes.ts logout and targeted session termination, end-others in
  account-notices.ts and password reset via account-recovery-routes.ts use
  session revocation with subscription cleanup when configured. Check also
  membership removal in postgres-sharing-repository.ts. Idle or absolute
  expiry alone can leave a row unmarked. Enqueue and claim filter dead sessions
  and revoked subscriptions. Work already claimed can still arrive.
- drizzle/0014_notification_transport.sql cascades user or session deletion
  to subscriptions and subscription deletion to outbox rows. credential-retention.ts
  runs at startup and hourly. The session repository purges sessions when any
  expiry or revocation predates the thirty-day cutoff. A subscription revocation
  by itself starts no guaranteed receipt window. Authentication can end well
  before purge. Never infer a result from elapsed time.

Assume the client can correlate a retained registration with a disable attempt.
The receipt proves only that exact row was revoked at commit, regardless of
cause. It cannot establish who did it, absence of replacements, cancellation of
in-flight delivery, provider teardown or a device-wide preference.

## A. Smallest candidate for sensitive backend qualification

Keep the route, existing state-change guard and response format. Derive both
user and session exclusively from authentication. No device bearer, browser
marker, installation, fingerprint, household role or supplied owner override.
Preserve authentication failures (401), CSRF/origin rejection (403) and existing
service errors before revealing any target state.

| Authenticated target                                                                                                      | Response                        | Subscription effect                            |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------- |
| Exact owner and session, active                                                                                           | Empty 204 after commit          | Revoke once and audit the transition           |
| Exact owner and session, retained revoked row                                                                             | Identical empty 204             | No timestamp change or second transition audit |
| Malformed UUID, absent or purged row, other user, or any different session even under the same account, active or retired | Same 404 Subscription not found | None                                           |

Use no-store responses, identical miss body and headers, no reason, redirect,
replacement hint or unscoped fallback lookup. Normalize routable invalid input.
Transport parsing failures convey no row information. Keep failures generic.
Redact raw paths at ingress and application level before enabling this route.
Exclude identifiers, cookies, CSRF, provider data, parameters and raw errors
from logs, traces, telemetry and test reports. Preserve required structured
security audit attribution in the database without adding target IDs or secrets.

Replace the boolean at this call site with internal changed, already revoked
and miss outcomes. In one PostgreSQL transaction on one connection:

1. Lock the authenticated session first and recheck its user, selected household,
   active membership and expiry against wall time after waits. Fail closed on
   stale authorization. Serialize membership changes consistently with existing
   removal locks. Recheck after target contention before accepting a result.
2. Select only revocation state by primary key AND authenticated user AND
   authenticated session FOR UPDATE. On miss return the opaque failure. On
   retained revocation return the receipt without touching the row.
3. Otherwise update with the same triple and active predicate, require exactly
   one affected row and insert the existing revocation audit through that same
   transaction. Roll back on audit failure. Send success only after commit.
   Treat uncertain commit as unknown. Never repair historical audit gaps by
   inventing an event on replay.

Concurrent deletes serialize on the retained row. If logout wins, authentication
fails. If DELETE wins, later logout can prevent replay. A replacement winning
first leaves the old row eligible for replay only in its original scope. A POST
winning later can still create a live row. Fence registration separately.

## B. Changed session and unknown registration

Keep A closed across logins. First offer retry in the original session if
available. Otherwise offer normal sign-in to the original account and an
explicit review of signed-in devices. Existing account session revocation or
“end other sessions” can reduce exposure but gives no individual receipt.
The session list excludes revoked and absolutely expired sessions and can
include idle-expired ones. Never automatically sign out other devices.

For separate approval, offer **Turn off alerts on all devices for this account**
after fresh authentication (reuse the account deletion ten-minute freshness
check, state-change guard and explicit confirmation showing the current
account and impact). This disrupts other devices. Keep it optional and outside
ordinary retry. Proposed POST to `/api/account/notifications/disable-all` takes
only fixed confirmation, no target or old credential. In one transaction lock
the authenticated user, revalidate auth, retire every active subscription for
that user across sessions and channels including expired-session remnants,
and audit the aggregate change once when nonempty. Empty 204 after commit
even for zero matches, no counts or per-row facts. Preserve camera preferences.
Require subscription creation to share the user lock and revalidate session
before insert. A later registration can still win, including a delayed request
that reaches the server after the sweep. Repeating after a lost reply can
disable newly enabled devices, so require renewed informed confirmation.

This confirms account scope at one instant only. With legacy ID-only state
there is no trusted binding to the original account. Switching accounts and
sweeping the wrong one must never clear that pending item. For future flows
evaluate a server-issued, non-secret account binding saved atomically with
enrollment intent before POST, compared locally against authenticated account
context on return. It grants no authority. Require separate privacy review,
durable ordering against outstanding POSTs and proof of matching account and
generation before allowing aggregate resolution. Until qualified, keep unknown
outcomes pending, including an orphan POST, missing binding or purged evidence.
No token cache, old-session restoration, ID-based lookup across sessions,
automatic registration or time-based dismissal.

## Client and rollout gates

The read-only #249 draft at 2217c5d in NotificationSettings.tsx and its tests
retain a browser key after ambiguous DELETE and a desktop pending marker beside
the saved ID. They recheck storage around async work. api.ts maps 204 to
undefined. App.tsx catches cleanup errors during sign-out. The Android cleanup
proposal requires a durable native pending state. Current Android teardown can
lose the ID and absorb failure. These clients have different evidence.

- On narrow mobile screens and desktop Settings keep a visible status and
  keyboard-accessible Retry beside the channel after restart. One tap normally
  suffices. Keep sign-out and independent preference controls usable. Announce
  changes accessibly. Avoid repeated prompts or background retry loops.
- Confirm browser unsubscribe or absence before saying “Off in this browser”.
  On uncertain unsubscribe recheck locally. Desktop uses authenticated realtime
  and may still alert until confirmed. Persist intent before waiting. On Android
  require negotiated bridge support, checked durable local suppression before
  SDK work, separate provider status and locked matching acknowledgement.
  Older shells with missing ID show cleanup unavailable. Never treat null as proof.
- Show “Account cleanup unconfirmed” on offline, timeout, 404, auth loss,
  server error or unexpected response. Offer sign-in when needed and device
  review on changed scope. Only accept exact direct 204 from the intended
  authenticated endpoint with redirects rejected. Recheck pending ID, channel,
  generation and account context before durable clear. Re-read on failed clear.
  Fence tabs, delayed callbacks, refresh and outstanding POSTs. A changed ID
  triggers recheck. Block enable while unresolved and require explicit opt-in
  afterward. Never copy native IDs to web storage.
- Older servers still return ambiguous 404. Mixed pools can strand retries.
  Qualify backend first, then compatible hosted pages, cached pages and shells.
  Old pages may discard 404 or suppress errors. Gate rollout on version handling
  and registration fencing. Rollback preserves pending state and existing rows.

## Qualification plan (future approval only)

Use an owned disposable local PostgreSQL instance with synthetic fixtures,
isolated role and network, no outbound delivery or workers. Verify ownership,
actual target and isolation independently before migrations or reset. Require
NODE_ENV=test, dedicated TEST_DATABASE_URL ending in _test, no development
connection, and test-database.ts guards. Its reset truncates with CASCADE and
prints target details. Suppress identifying output before running. Serialize
resets, discard the instance afterward and stop if isolation is uncertain.

Extend notification.integration.test.ts with real Fastify injection, session
cookies, CSRF, PostgresStore and migrated tables. Use live relative dates for
auth instead of the fixed historical fixture. Existing encryption, session
revocation and invalid-delivery cases exercise persistence, not HTTP replay.
Use synthetic encrypted inputs and no external sends. Assert via independent
committed reads with sanitized failures.

1. Reproduce today's failure first. Discard a completed DELETE response,
   retry with the original cookies and check identical 204, stable timestamps,
   one transition audit and no new claim. Race independent connections behind
   a lock barrier. Force audit failure with an isolated test-only database
   fault and verify rollback then retry. Seed a legacy committed revocation
   without audit and verify replay does not fabricate history.
2. Exercise the table for live and retired rows with sibling login, foreign
   account in the same household, random and invalid targets. Compare public
   miss responses and unchanged state. Check missing cookie, device credential,
   bad CSRF, wrong Origin, inactive membership, idle and absolute expiry,
   logout, remote revoke, end-others and purge across the cutoff. Race logout
   and expiry against lock waits. Verify cascade and distinguish delivery
   exclusion from stored revocation.
3. Replace by fingerprint and separately by installation tuple. Retry old ID
   and verify successor remains live. Exercise terminal provider invalidation
   through repository state only. Drop POST response after commit and prove
   that deleting the predecessor leaves the orphan. Check sanitized application
   and proxy output separately. Injection cannot prove wire loss or timing
   indistinguishability. Use a local dropping transport for actual disconnect.
4. Only if B is independently approved, verify freshness, confirmation,
   empty and populated sweeps, account isolation, audit rollback, response loss,
   concurrent POST ordering and wrong-account refusal to clear local state.
   Extend #249 interaction cases and native fake-store checks for restart,
   stale receipts, persistence failure, mixed versions and delayed enrollment.
   Verify narrow and wide layouts manually. Database results cannot establish
   physical suppression, SDK deletion, provider delivery or client durability.

Root decision requested on A and its isolated qualification only. B, client
integration and release remain separate. This review used source inspection
only. No database behavior, deployment logging, device or provider result has
been verified.
