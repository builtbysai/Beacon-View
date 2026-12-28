# ADR 0127: Optional on-device categories for saved motion

Extends ADR 0075's local-only experiment for a feature-enabled Android build.
The normal build stays model-free. A device user must deliberately turn on
Object labels while in visible Camera Mode. Stop sharing with the same control;
unpairing clears that preference. Labels belong to motion events and expire
or are cleared with them. Authorized history viewers can see those estimates.

Reuse the pinned EfficientDet Lite0 model on an already due motion sample,
never as a second continuous analyzer. Reject labels when motion is disabled,
when ignored zones exist (whole-frame inference), on failed/skipped analysis,
or after capture generation or privacy changes. Do not infer identity, send
frames to a provider, or persist boxes, raw scores or arbitrary detector text.
The category vocabulary is person, car, bicycle, dog and cat. A 0.65 threshold
is a provisional confidence floor, not a measured accuracy claim. A label
describes an object in the frame, not necessarily the cause of the motion.
Google ML Kit's built-in coarse classification does not supply this vocabulary.

The server checks the current zone configuration under the existing source
lock, applies the existing permissions, quiet hours and cooldown, and writes
a bounded array in the event's existing JSON metadata. Treat labels as device
assertions, never as authorization. Category filtering is before pagination
and after household/camera access checks. Historical events remain readable.
No changes to notifications, recording triggers, retention, or OAuth.

## Release and reversal

Ship API before enabling a model-capable Android build. Use Motion then
Detected object in Activity. Set -PsmartDetectionEnabled=true only in a
controlled build. Confirm all five labels, rotation, false positives, model
failure, privacy, ignored zones, thermal impact and frame delivery on approved
hardware before release. Ordinary builds keep this option off.
Roll back the viewer and API to the previous images and use the default Android
build. The old server ignores the extra wire field. Existing metadata remains
subject to the original household retention and deletion policy.
