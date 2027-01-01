# ADR 0134: Bound guest media at the camera during signaling silence

Status: proposed for #228.

The hub already checks the stored grant, schedules expiry, releases the talk
floor and sends peer-left. An observed socket failure also tears down camera
peers. A silent signaling partition can leave a negotiated WebRTC path working.
Neither producer previously had an independent guest clock.

Only the authenticated server-to-camera viewer-ready message gains optional
guestRemainingMs, the remaining whole milliseconds at admission dispatch.
The hub derives it from the stored expiry. Viewer messages cannot set or renew
it. Signed-in admissions omit it. The field only shortens use of an admitted
peer. Existing camera enablement, standby wake, privacy and authorization
checks still apply. ICE restart and talk messages never extend the deadline.

Updated browser Camera Mode (including shells loading that code) counts from
message handling, including asynchronous wake. It takes the greater of
monotonic elapsed time and wall elapsed time to account for sleep. A forward
clock jump can end a guest early. Checks run at most 30 seconds apart while
scheduled normally. Android starts at socket parsing before main-thread
dispatch, uses elapsedRealtime including deep sleep and rechecks at most
one second apart while scheduled. Short final intervals use the time left.
Both reject invalid or exhausted durations before starting a peer, recheck
after media preparation, guard against stale timers and cancel on teardown.
Expiry closes just that connection and its talk audio. Shared capture follows
the existing camera lifecycle. The server independently releases the talk
floor and enforces the grant even if the producer ignores this field.

A missing field preserves existing behavior, including upgraded cameras on
older servers. Older installed producers ignore the field and depend on
server signaling or detected disconnect. A delayed admission can add transit
time. Suspended pages, timer throttling, device sleep, scheduler stalls or
buffered media can delay observable cutoff. Early revocation during a silent
partition may go unnoticed until local expiry or signaling recovery. TURN
credentials and allocations have separate lifetimes. Physical Android and
older installed clients still require acceptance.

Deliberate link revocation now disconnects only peers admitted through that
specific internal household/grant ID, after the authorized database update
succeeds. The ID is not added to signaling messages. The hub increments a
revocation version and guest admission checks it across the asynchronous
lookup. A changed version retries once against the database; repeated churn
fails closed. This prevents an older query snapshot from admitting a peer
after the same process already disconnected the revoked grant. The bounded
version avoids retaining revoked grant IDs. Periodic authorization checks
remain the fallback for other authorization changes or other API processes.
This is not a guarantee of immediate cutoff during a silent camera-signaling
partition; the producer's independent expiry deadline remains necessary.
