# ADR 0076: ONVIF/RTSP IP-camera protocol selection and threat model

Date: 2026-09-26

## Status

Proposed. This satisfies ADR 0067's requirement 1 ("select a device class and
protocol, document its threat model and authentication flow") only. It does
not enable, build, or authorize an adapter. Per ADR 0067, requirements 2-5
(capture-indicator proof, least-privilege scopes, a reviewed household/
platform migration, and real-hardware-or-simulator testing) all remain open
and are listed below as explicit prerequisites, not implied by this ADR.

The owner selected IP-camera bridging as the track to explore, with no
specific vendor hardware in hand yet -- this is exploratory design, matching
how ADR 0073 began the smart-detection experiment before any device was
available.

## Device class and protocol

**Device class:** ONVIF Profile S conformant IP cameras and NVRs on the same
local network as the household -- the common case for consumer/prosumer IP
cameras per `docs/cross-platform-and-iot-research.md`. Profile T (H.265, richer
metadata) is out of scope for a first design; support it later only if a real
device needs it.

**Discovery and control:** WS-Discovery (multicast) to find devices, then
ONVIF's SOAP-based Device and Media services to read device capabilities and
obtain the camera's RTSP stream URI. This is a request/response control-plane
protocol, not the media path itself.

**Media transport:** RTSP carrying H.264 over RTP -- not WebRTC. Beacon's
viewer only speaks WebRTC, so a local media bridge is required (see
"Architecture" below); nothing about this ADR changes the viewer.

**Explicitly excluded:** any camera whose primary transport is a vendor cloud
/ P2P service rather than direct LAN access. The existing
`packages/shared-types/src/device-integration.ts` planning contract already
models this as `DeviceTransport = 'local-network' | 'vendor-cloud'`; only
`'local-network'` is in scope here. A camera that requires phoning home to a
vendor server for setup or streaming is a different, larger threat-model
problem (Beacon would be trusting that vendor's infrastructure, not just its
firmware) and needs its own separate decision if ever pursued.

## Threat model

This is a materially different trust boundary than Beacon's own Android
agent, which is Beacon's own code end to end. An ONVIF/RTSP camera is
third-party firmware Beacon does not control:

- **Weak/default credentials are common.** A large, well-documented fraction
  of consumer IP cameras ship with default or weak credentials, and many
  expose RTSP with no authentication at all if left at factory settings.
  Beacon must never assume a discovered camera is safe to connect to
  automatically; the household member must explicitly supply credentials for
  a specific device they attest they own or are authorized to use, the same
  language already used for QR/pairing setup (see `CameraModeUi.kt`'s
  "Pair only a device you own or are authorized to use").
- **No guaranteed visible capture indicator.** ADR 0067 requirement 2 is a
  hard gate: "For any camera, prove that capture is visible at the physical
  source and that privacy mode stops it immediately. A device that cannot
  meet this requirement cannot be a Beacon camera source." Many IP cameras
  have no local indicator LED, or firmware that can disable one without the
  owner's knowledge. **This ADR does not resolve that gate.** It is a
  hardware-selection constraint each specific camera model must be evaluated
  against individually, not something Beacon's software can compensate for.
  No IP-camera adapter should reach setup UI for a model that hasn't been
  individually verified against this requirement.
- **Weaker authentication than Beacon's own token model.** ONVIF SOAP calls
  typically authenticate via WS-UsernameToken (a hashed password digest, not
  a modern bearer token) or, on older devices, HTTP Digest. RTSP streams
  commonly use HTTP Digest or nothing. Treat the camera's own credentials as
  a weaker secret than a Beacon-issued device credential, store them
  encrypted at rest exactly as other device credentials are, and never reuse
  a camera's credential for anything beyond that single camera's own API
  calls.
- **The bridge, not the camera, becomes Beacon's new attack surface.**
  Whatever component speaks RTSP/ONVIF to the camera and re-serves the media
  as WebRTC now holds the camera's credentials in memory and is a new network
  service. It must run on a trust boundary no more permissive than the
  household's own local network access already requires, and must not be
  reachable from the public internet directly (only via Beacon's existing
  authenticated signaling/session model, same as every other camera source).

## Architecture (design only, not implemented)

A local media bridge -- **MediaMTX** or **go2rtc**, both mature, actively
maintained, open-source RTSP-to-WebRTC converters -- would sit between the
camera and Beacon's existing signaling. This is new infrastructure with a
real, recurring hosting/operational cost, unlike Beacon's current
architecture where the camera device itself is the only new compute a user
provides. Whether this runs per-household, self-hosted by the user, or as a
shared Beacon-operated component is an open, owner-level cost/ops decision --
this ADR does not make it.

## Requirements still open before any adapter exists (ADR 0067, restated)

1. ~~Select protocol and document threat model~~ -- this ADR.
2. Prove, per camera model, a visible and tamper-resistant capture indicator
   equivalent to Beacon's own promise. Unresolved; likely excludes many
   camera models by default.
3. Define least-privilege data/control scopes, retention, deletion, vendor
   (here: camera firmware/bridge) outage behavior, and local-network request
   restrictions.
4. Extend the household authorization model and database platform
   constraints in a reviewed migration.
5. Test against a protocol-conformant ONVIF/RTSP simulator (no real hardware
   is available in this environment) before any real hardware or exposing
   setup UI. A simulator run is explicitly not equivalent to real-hardware
   acceptance and does not close this requirement on its own.
6. An explicit owner decision on the media-bridge hosting/cost model.

## Consequences

Recording this now gives IP-camera work a reviewable starting point without
committing to hosting cost, writing a network-facing service, or touching the
household authorization model yet. It does not move IP cameras out of the
roadmap's deferred table.

## Offline proposal fixtures (design review only)

The shared policy evaluates synthetic proposals for [Profile T](https://www.onvif.org/profiles/profile-t/)
and legacy [Profile S](https://www.onvif.org/profiles/profile-s/). Profile S is being phased out.
Profile T is included here to evaluate H.264 proposals before model selection. This does
not expand the approved adapter scope. Profile membership alone cannot establish the
selected stream codec or conformance. See the [ONVIF streaming specification](https://www.onvif.org/specs/stream/ONVIF-Streaming-Spec.pdf).

Fixtures model user-initiated, revocable, authenticated live video only. They use
a manual HTTPS control URI and an RTSP H.264 stream on the same canonical RFC1918
IPv4 literal. The ports may differ. Hostnames, redirects, inline credentials, queries,
fragments and encoded paths are rejected. The result is a fixed diagnostic code.
Authentication flags are simulated facts and cannot serve as authorization evidence.
A private address alone proves neither LAN membership nor device identity.

Before any connection, a future household-local bridge must verify the actual
interface, route, peer and approved ports, enforce authentication and revocation,
and keep credentials in the local OS credential store. The candidate hosting model
uses existing household hardware with no subscription. Its electricity, maintenance
and availability still need owner review. Hardware review must record exact Bosch
model and firmware, indicator behavior, immediate source privacy stop, supported
stream settings and behavior after access revocation or interruption. All gates
above remain open. The fixture validator performs no discovery, pairing or playback.

## Actual synthetic RTSP transport lab (2026-12-31)

The media bridge path was exercised independently on existing Windows lab hardware using the official [MediaMTX v1.23.0](https://github.com/bluenviron/mediamtx/releases/tag/v1.23.0) Windows binary (MIT) and FFmpeg. The release archive SHA-256 was verified against the GitHub release asset digest `4bd2a2d5347c9644faa1479aacfb6bd7d376870f4b27a60de829ac8d3c5a1534`. `scripts/Test-BeaconRtspBridge.mjs` recreates the isolated loopback-only experiment; set `MEDIAMTX_PATH` to a verified local binary and optionally `FFMPEG_PATH` or `BEACON_QA_CHANNEL`. No provider or hardware is required.

The fixture published synthetic H.264 640×360 at 15 frames/s over RTSP/TCP with digest authentication, then pulled it on demand into a separate path and served actual WebRTC/WHEP to Chromium. Publisher, bridge reader and viewer had distinct path-scoped credentials. Anonymous viewers, a publisher reading the bridge, and a viewer reading the source were all denied. Chromium rendered 15 H.264 frames in approximately 1.8 seconds (2.0 seconds in a repeat with the checked-in harness), with zero reported packet loss and no audio tracks. Removing the last authenticated viewer stopped the on-demand source. All fixtures were local, temporary and stopped afterward; no public port, recording, personal camera, account or paid provider was used. An initial Docker-internal-network fixture was unreachable from the host on Windows; this was not treated as a protocol or application failure. The loopback native fixture avoids that test-environment limitation.

This verifies transport feasibility, **not ONVIF discovery, camera conformance, household authorization, media privacy at a physical source, native parity, WAN latency or an integrated Beacon adapter**. The control plane still needs a conformant simulator and model-specific hardware evidence. The existing physical-source and hosting approval gates remain intact; no production feature is enabled by the fixture.

## Representative Bosch models: evidence required before lab pairing (2027-01-01)

The following vendor documents inform test order, not an approved-device list. Exact firmware and ONVIF database entries must be checked on the bench; series-level product sheets cannot prove the suffixed variant, installed firmware, or feature behavior.

| Model                                           | Published support                                                                                                                                                                                                                                                                                                                                                 | Qualification order                                                                      |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| NDE-5703-A (FLEXIDOME outdoor 5100i)            | [Exact model sheet](https://cdn.commerce.boschsecurity.com/public/documents/NDE_5703_A_Data_sheet_enUS_98577407755.pdf): 5 MP, S/G/T/M; Media2 for H.265.                                                                                                                                                                                                         | First candidate, test T with H.264 and a verified TLS endpoint.                          |
| NDI-4502-A-A (FLEXIDOME IP indoor 4000i)        | [Manufacturer parts list](https://media.boschsecurity.com/fs/media/pb/media/support_1/spare_parts_1/bosch-videosystems-spareparts-overview.pdf#page=457) identifies the variant; [4000i product sheet](https://cdn.commerce.boschsecurity.com/public/documents/FLEXIDOME_IP_indoor__Data_sheet_enUS_32585476363.pdf) lists S/G/M and H.264/H.265.                 | Legacy S candidate; verify exact variant/firmware.                                       |
| NIN-63023-A3-A (FLEXIDOME IP starlight 6000 VR) | [Manufacturer parts list](https://media.boschsecurity.com/fs/media/pb/media/support_1/spare_parts_1/bosch-videosystems-spareparts-overview.pdf#page=501) identifies the variant; [6000 VR product sheet](https://cdn.commerce.boschsecurity.com/public/documents/NIN_6300_Data_sheet_enUS_22838429195.pdf) lists S/G/M/T at family level, HTTPS, RTSP, and H.264. | Second T candidate if exact firmware matches; verify legacy compatibility independently. |

ONVIF recommends T rather than S for new integrations ([Profile S retirement](https://www.onvif.org/pressrelease/onvif-to-end-support-for-profile-s/)). The [conformant products database](https://www.onvif.org/conformant-products/) is authoritative per specific firmware, not per marketing family. The official [device test tools](https://www.onvif.org/profiles/conformance/device-test-2/) require member access; public test specifications can guide a free protocol fixture. Do not claim conformance merely because a SOAP stub or RTSP bridge works, and do not purchase membership just for this experiment.

The next isolated lab gates are:

1. Use a single explicitly approved, physically isolated camera or a known synthetic source. Disconnect vendor cloud, unrelated recorders and audio; keep the camera aimed at a non-personal test chart. Record the model, firmware, exact ONVIF registry entry and current vendor security advisory status; install only verified manufacturer firmware if separately approved.
2. Read-only ONVIF discovery/control in the fixture: identify the endpoint, service addresses, media profiles and H.264 stream URI. Verify returned addresses against the enrolled device identity and local transport policy; reject unknown routes, changed hosts, invalid certificate, credentials in returned URLs, malformed/multiple profile responses and redirects. No default-password probing or unattended network scanning.
3. Measure time from explicitly requested view to first decoded frame, stop on viewer exit, and prove a separate unauthorized viewer cannot read the stream. Verify real reconnect after a link interruption, with no automatic capture following revocation. No recording until a later approved scope.
4. Observe the physical source during viewing, privacy activation and outage. A power LED, static privacy mask, or termination of the RTSP pull is not proof that the sensor or onboard recording stopped. Vendor privacy-mask/blur features can leave the sensor active (see [CPP14 release notes](https://downloadstore.boschsecurity.com/FILES/Bosch_Releaseletter_CPP14_FW_9.40.0132.pdf#page=22)). Do not treat a configurable LED as tamper-resistant evidence. If the source cannot meet the existing physical indicator and immediate privacy-stop gate, exclude it from Beacon rather than relabeling a disconnected viewer as privacy mode.
5. After successful physical checks, review the household-local hosting decision, scoped authorization and data-lifecycle migration separately; no public port or automatic enrollment. Record only non-sensitive pass/fail evidence and redact credentials, private addresses and identifying images.

All three models remain **unqualified**. The actual bridge lab is not control-plane or physical acceptance.

## Independent ONVIF control-plane simulator trial (2027-01-01)

The MIT-licensed [onvif-simulator v0.4.0](https://github.com/GyeongHoKim/onvif-simulator/releases/tag/v0.4.0) claims Profile S device coverage. We used its Linux AMD64 release archive, checked against release digest `4df6cd5ce282ccd49c58db69255972c7f4e8c75dcfdc4dc18cf843cfe655dc5d`, in a non-root, capability-dropped, read-only Docker container with networking disabled and no ports published. Only an isolated synthetic H.264 test file and temporary fixture configuration were mounted. No hardware discovery, external account, camera, provider or production endpoint was contacted.

An independent local SOAP client using fresh WS-UsernameToken password digests passed GetDeviceInformation, GetCapabilities, GetProfiles and GetStreamUri; the returned URI identified the expected profile and RTSP port without embedded credentials. No credentials and incorrect credentials each yielded HTTP 401 SOAP faults; an unknown profile yielded HTTP 400 with a SOAP fault. This was HTTP inside a networkless lab, not an accepted TLS control endpoint.

**Important negative result:** the simulator's RTSP listener accepted an anonymous reader and a reader with incorrect credentials, despite the ONVIF control-plane authentication setting. In two runs, FFmpeg decoded 15 synthetic video frames for each of anonymous, incorrect and correct credentials. [The pinned RTSP source](https://github.com/GyeongHoKim/onvif-simulator/blob/v0.4.0/internal/rtsp/server.go) confirms stream lookup without an equivalent RTSP authorization check. The isolated simulator is therefore useful only for limited control-plane/error fixtures and **fails Beacon's authenticated media acceptance**. It must never be exposed on a real network or used as an approved media source. The separately authenticated MediaMTX trial above is still valid, but is not proof that a physical ONVIF camera protects its media.

Before accepting a physical source, verify authenticated ONVIF control **and** independently test that the RTSP stream rejects anonymous and invalid credentials. Reject insecure sources rather than silently falling back, even if they advertise an ONVIF profile or a valid stream URI through authenticated control. A complete protocol-conformant, TLS-protected simulator or physical acceptance remains outstanding. No adapter, deployment, or production setting was changed.
