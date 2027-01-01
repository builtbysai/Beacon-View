# ADR 0132: Convey explicit Camera Mode stop to live viewers

Status: proposed.

When a person presses Stop camera in browser Camera Mode (including the desktop
shell), the producer intentionally stops sharing. This is distinct from losing
signaling, camera hardware failing, a page reloading, switching sources, changing
privacy, or revoking a credential. A WebSocket closure is not evidence of the
person's intention.

Advertise the optional `supportsCameraStop` flag on the existing authenticated
`device-ready` message. Only the explicit Stop button sends the new
`device-stopped` message, before closing its peers and releasing capture. The
server accepts it only on the current producer socket registered for that camera;
there is no camera ID or viewer ID in the message to spoof. It ends that
camera's connected and negotiating viewers and sends the existing
`peer-left` message with the corresponding connection ID and
`camera_stopped` reason code. A replaced producer, a viewer, or unrelated
camera cannot terminate another producer's sessions. Media cleanup remains
local and immediate even when signaling is unavailable.

The recipient matches the connection ID and its active connection generation,
cleans up the stream, microphone, recording and retry state, presents a neutral
"Camera stopped sharing" message, and offers a manual Try again action.
Transport failures remain automatically retryable. For an admission overlapping
an explicit Stop, the API retains a bounded, process-local recent-stop notice
(up to 15 minutes, maximum 4,096 cameras). A new authorized producer clears the
notice before accepting viewers. Admin removal, disable, restart and privacy
changes also clear it. Its absence never asserts intention; it is neither
durable presence nor a new privacy or authorization state.

Old producers continue to send ordinary disconnects; the server cannot infer a
Stop from them. New producers connected to an older API use ordinary
disconnects (no capability flag). Older viewers ignore the new reason as they do
other unknown failures and retain their existing retry behavior. Both the API
and web viewer need this release for the new message. Native Android Camera Mode
has privacy and account-disconnect actions, not this ordinary Stop button;
those paths are not relabeled. The Android WebView and desktop shell use the web
viewer and inherit the new presentation. There is no database migration, new
permission or device release requirement for browser Stop or web viewer behavior.
