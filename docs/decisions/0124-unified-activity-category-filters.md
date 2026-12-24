# 0124: Unified Activity with saved-history category filters

## Decision

On November 2, 2026 the owner chose one Activity timeline with filters instead
of separate Motion and Security views as the primary way to explore events.
Build on the existing merged motion/household timeline and audit store from
ADR 0057, rather than introducing a second event store or copying raw audit
records into a new client API.

The initial slice adds Motion, Recordings, Devices, Security and Household
filters alongside All. Category selection sends the existing allowlisted
`eventType` query parameters to `/api/activity` before offset pagination. Motion
uses its existing cursor API and is not fetched for a household-only category.
Both feeds retain the selected camera and date filters on subsequent pages.
Search, counts and sorting describe loaded events, not a global search/count.

All retains the existing default timeline: motion and relevant household
activity, with recording lifecycle noise omitted because clips attach to their
originating motion events. Explicit Recordings selection can query those
retained lifecycle events. It does not retrieve expired/deleted audit data or
change retention. No schema or backend contract change is needed for this slice.

Household categories remain owner/admin only. Viewers and guests use authorized
motion history without requesting household audit events. Losing administrator
eligibility clears private history/details and resets a selected household
category to Motion. The Security category uses the existing household access,
privacy and membership allowlist; it does not expose account login records or
broaden access to another household or user.

Filter controls wrap on small screens so every category is discoverable.
Recording share-link events have explicit human-readable labels. A recording
audit row is not itself permission to fetch or share the underlying clip.

## Evidence and remaining scope

Workflow regressions cover recording history outside the default page,
category-aware pagination with camera/date selection preserved, and loss of
administrator access while Security is selected. Existing merge-order, retry,
filter-reset, private-detail and motion-history tests remain in place.

Lint, web typechecking/build and the web regression suite passed. Isolated
Edge fixtures at phone and desktop widths checked category navigation, saved
history queries, fitting controls and automated WCAG checks after transitions
settled. No live account, camera, media or production service was used.

Issue #20 remains open for richer per-event recording/sharing detail where the
current contract lacks it and end-to-end acceptance of the combined product
flow. This UI slice does not close physical-device issue #21 or release gates.

## Follow-up: readable historical details

The November 2 detail slice interprets existing lifecycle/failure codes and share
expiry in the drawer. It never prints arbitrary metadata, share URLs/tokens or
unknown provider errors. Known failure reasons have readable descriptions;
unknown reasons and malformed calendar dates fall back safely. A successful
audit insert/report does not mean a recording succeeded. Available/deleted/link
events describe what happened at that time, not live clip/link availability.
Existing rejected-view reason labels are reused. No backend payload, schema,
retention or permission changed.

Workflow regressions and isolated phone/desktop drawer/accessibility checks
passed. Device-originated failure audit coverage and richer lifecycle/source
context remain backend work, with atomicity/idempotency/database checks required.

## Follow-up: recording events from the backend (December 23, 2026)

A camera's own failure report changed the recording but wrote no event, and a
clip the camera finished uploading was recorded without a household, so neither
appeared in Activity. Deletion and share-link events did not name the camera, so
the camera filter hid them.

Recording failure, completion, deletion, sharing and revoking now write their
event in the same transaction as the change. The household, camera and names
come from the recording, not from the caller, and names are kept as they were at
the time (ADR 0057). A repeated failure report adds no second event; a retry that
fails again does. An event caused by the camera itself names no person, except
completion, which keeps naming the owner whose Drive holds the clip. No event
type, permission, retention rule or table changed, and older events stay as they
were.

Not covered: clips the server gives up on after a timeout, or whose upload
session could not be started, are still marked failed without an event.
