# Recent web assets during a deploy

Keep the current build's immutable asset tree separate from `/srv/compat-assets/assets`.
The guarded manual release invokes `prepare-web-compat.sh` as root with the exact
new release context and one or two prior reviewed web image IDs. It extracts
only the original hashed public assets, validates file names, limits size and
requires duplicate names to be byte-identical. The compatibility directory is
empty for ordinary development builds. Caddy tries current assets first, then
those retained assets, and returns 404 for a genuinely missing asset, never HTML.
Do not retain assets from security-revoked releases. Verify old and current asset
checksums, missing asset 404 and privacy headers before marking a release live.
Do not retain old HTML, service workers or provider/account/media data.

The service worker refuses HTML responses in asset caches and evicts previously
cached HTML there. A lazy import that cannot load renders a section-level
recovery action, leaving navigation mounted; it never forces an automatic reload
or reloads while active work is registered. An explicit reload still updates the
whole tab. Older open tabs beyond the bounded retained releases may need reload.
The existing live update banner remains unchanged.
