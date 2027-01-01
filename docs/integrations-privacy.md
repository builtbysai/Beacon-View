# Beacon Integrations: scoped access and trust

Approved January 1, 2027. Design and delivery order only; no API, credential, external client, account data or deployed endpoint is enabled by this document. Complete P0 deletion and offline reliability first.

## Initial value

A user can explicitly grant an integration access to the current health of selected cameras, such as whether a device is online, stale or unknown and its reported battery level. A custom dashboard or Home Assistant can use those same status values. Future optional event grants can enable a porch-light automation after person detection or show the last ring time. Never infer that someone is home or away from a device's connectivity.

## Authorization boundary

- All integration access is off until the current authorized owner creates a named grant and selects individual existing devices and data scopes. New devices are excluded. No wildcard grants, shared account keys or browser/device credentials passed through to external clients.
- Begin with the smallest read-only health response and explicit unknown state. Device names, motion/person/doorbell history and occupancy are separate opt-in scopes; don't expose raw media, thumbnails, microphones, clip IDs/URLs, pairing secrets, Drive credentials, full diagnostic logs, remote camera activation, deletion, account management or other control tools.
- Scope grants to a household, explicit device IDs, intended client/resource audience and action. Test authorization on every request and at response time. Recheck current membership, selected device and grant state. Expiry, device removal, privacy/revocation, owner change and master disconnect fail closed. Unknown resources and cross-account IDs cannot reveal existence.
- Prefer short-lived OAuth access tokens with PKCE, resource/audience validation and narrowly scoped grants for remote MCP. A local developer token, if justified, is a separately named, expiring and revocable credential stored hashed, never logged. Never accept a token issued for another resource or pass it downstream unchanged. No new public port, third-party AI API or paid service.
- User interface: Settings > Integrations, off by default; each named integration shows exactly what it can read and which devices are selected, expiry and last use. Allow individual disconnect and a master disable. No silent reauthorization or broad permissions by default.
- Audit only actor/integration, action/scope, time and success/denial. Keep limited retention; redact credentials, private names, URLs, events, media or diagnostic details from logs. Explain that disconnect stops future access but cannot retrieve data already shared to an external client. Do not treat MCP annotations or client confirmation as authorization.

## Delivery order and qualification

1. Versioned, read-only health API and synthetic test fixtures: cross-household isolation, unauthorized device enumeration, expiry/revoke during concurrent reads, owner changes, token theft/replay, malformed requests, request budgets, cache and telemetry redaction. Verify default disabled has no public route/capability.
2. Local Home Assistant read-only integration against the same scoped API; explicit selected devices, rate-limited polling with backoff. No arbitrary outgoing webhooks or internet-facing home service. Separate opt-in event scopes and signed narrowly scoped delivery only after privacy, SSRF, replay and retry review.
3. Optional MCP adapter to present the same small read-only tools (not an alternate access boundary). Verify OAuth discovery, audience, PKCE, current permissions, revocation on every call, bounded tool results, malicious client/tool inputs and prompt-injection-resistant data minimization. No hidden sharing or write tools. Use synthetic client tests before separately authorized real account validation.

Maintain a separate threat model and release review before enabling each phase. All implementation and migration gates remain: exact CI, independent security review, verified isolation, backup and rollback, no actual account or media tests without authorization. No claims of compatibility with external clients until tested. No subscriptions or fees required on Beacon's side; third-party client plans remain independent.

## References

- [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [MCP security best practices](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices)
- [OAuth security best current practice (RFC 9700)](https://datatracker.ietf.org/doc/html/rfc9700)
- [Home Assistant MCP server](https://www.home-assistant.io/integrations/mcp_server/)
- [Google Nest device authorization](https://developers.google.com/nest/device-access/api/authorization)
