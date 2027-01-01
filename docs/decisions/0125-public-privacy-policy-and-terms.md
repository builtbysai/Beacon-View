# ADR 0125: Public privacy policy and terms

- Status: Accepted (2026-12-26, ordered by the owner)

## Context

Google needs a public privacy policy and terms before the sign-in app can be published. `/privacy` and `/terms` showed
the app's sign-in screen, and the drafts in `docs/legal` were unfinished and older than clips, Google Drive, alerts,
guest links and clip links.

## Decision

- Both pages are plain HTML files in `apps/web-viewer/public`, with no sign-in. A shared same-origin script reads only the local theme preference. The pages remain readable without JavaScript. Caddy serves
  `{path}.html` before it falls back to the app. The welcome, sign-in, contact and trust pages link to them.
- The text follows the code: what the database stores, the Google scopes (`openid email profile`, `drive.file`,
  `drive.appdata`), what goes to other services, and the retention jobs. It uses the decisions the owner already
  approved (United States, adults, New Jersey law, retention, no ads, sale or AI training).
- The operator is named as on Beacon Remote's pages. Contact is the contact form; no address or email is shown.

## Consequences

- A change to stored data, Google access, services or retention must change the page and its date in the same pull
  request.
- `drive.appdata` is only used to check the connection. Whether to keep asking for it is a separate decision;
  no permission changed here.
- The pages have not been reviewed by a lawyer, and no postal address is given for legal notices.
