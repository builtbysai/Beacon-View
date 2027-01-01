const key = 'beacon.camera-shortcut-return.v1';
const ttl = 15 * 60 * 1000;

export function cameraShortcutPath(path: string): string | null {
  return /^\/cameras\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(path)
    ? path
    : null;
}

/** Only remember an explicit same-tab Google sign-in from a direct camera link.
 * The path is not an access grant. Inventory authorization still decides whether to open it.
 */
export function rememberCameraShortcutReturn() {
  try {
    const path = cameraShortcutPath(window.location.pathname);
    window.sessionStorage.removeItem(key);
    if (path)
      window.sessionStorage.setItem(
        key,
        JSON.stringify({ path, expires: Date.now() + ttl }),
      );
  } catch {
    /* Sign-in still works with storage disabled. */
  }
}

/** OAuth's ordinary web callback returns to /. Consume the one-time tab-local
 * intent only on its normal success/password-link flow; preserve the status query.
 */
export function restoreCameraShortcutReturn() {
  try {
    const value = window.sessionStorage.getItem(key);
    window.sessionStorage.removeItem(key);
    if (
      !value ||
      window.location.pathname !== '/' ||
      window.location.hash ||
      window.sessionStorage.getItem('beacon_pending_invite') ||
      window.sessionStorage.getItem('beacon.scan.browser.v1')
    )
      return;
    const search = window.location.search;
    if (search !== '' && search !== '?googleSignIn=linkRequired') return;
    const saved: unknown = JSON.parse(value);
    if (
      !saved ||
      typeof saved !== 'object' ||
      !('path' in saved) ||
      !('expires' in saved) ||
      typeof saved.path !== 'string' ||
      typeof saved.expires !== 'number' ||
      !Number.isFinite(saved.expires) ||
      saved.expires <= Date.now() ||
      saved.expires > Date.now() + ttl
    )
      return;
    const path = cameraShortcutPath(saved.path);
    if (path)
      window.history.replaceState(window.history.state, '', path + search);
  } catch {
    /* Discard malformed or unavailable state. */
  }
}
