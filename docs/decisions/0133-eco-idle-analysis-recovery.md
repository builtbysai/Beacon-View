# ADR 0133 — Detect stalled Android Eco idle analysis

Status: proposed for draft #193. Samsung qualification remains open.

The covered rear sensor delivered around 10 fps in Standard, Live and cooldown.
Both idle trials recorded zero analysis input and ERROR_CAMERA_DEVICE, including
automatic frame-rate selection. The trial supplied a separate buffer consumer.
Stream combination, surface readiness and HAL session transitions are hypotheses.
Low CPU during a stall provides no evidence of energy savings.

Use completed idle motion analysis as the heartbeat. CameraX can bind successfully
without delivering frames. At the normal 500 ms sampling interval, three seconds
allows six missed samples. Poll once per second on the main thread. After a stall,
use Standard sensor settings and its recorder-capable stream combination for
the remaining idle periods of this capturer. Keep idle sampling, classification
restrictions and zero outgoing video. The fallback can cost more power. Keep
the existing bounded bind retries. A second idle stall reports failure and
requires an explicit restart, privacy resume or source change. Only an existing
idle binding can trigger recovery. A new revision invalidates previous callbacks.

On a read-only Android 36 emulator with an emulated rear camera, the original
capturer with an attached COMPATIBLE PreviewView completed idle analysis with
zero outbound frames. With a detached compatible view, binding succeeded but
analysis input stayed at zero. With recovery, the detached run delivered 301
inputs and 23 completed checks in 15 seconds, with zero outgoing frames.
This is a separate reproducible surface risk. A test-only analyzer drop after
Standard startup also reproduced silent idle starvation on the original revision.
With recovery it resumed idle analysis, then delivered frames on Live demand.
Dropping both attempts produced a failure callback. Stopping during the first
window left the revision and output unchanged five seconds later.
The fixture used local demand and an in-memory observer. It did not exercise
the service, remote signaling, microphone or file recording.

Acceptance requires a newly authorized controlled Samsung test with the actual
service, attached production preview and background transition. Measure incoming
frames and completed motion checks separately through Standard, idle, Live,
cooldown and idle again. Verify motion promotion, viewer handoff, recording
finalization, switching, privacy and stop during recovery. Confirm either sustained
analysis or visible failure without cycling. Verify healthy idle again before
assessing energy use. Record only aggregate timing and sanitized error codes.
