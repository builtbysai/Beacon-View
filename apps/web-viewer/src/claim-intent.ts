// Only the short display code can cross the sign-in redirect. This never
// carries browser proof or submits a request on behalf of the account.
const key = 'beacon.scan.browser.v1';
const prefix = '#beacon-claim-v1=';
const pattern = /^[A-Z0-9]{10}$/;
export function browserCodeFromScan(text: string): string | null {
  try {
    const url = new URL(text.trim());
    if (
      url.origin !== location.origin ||
      url.username ||
      url.password ||
      url.pathname !== '/camera-mode' ||
      url.search ||
      !url.hash.startsWith(prefix)
    )
      return null;
    const code = url.hash.slice(prefix.length);
    return pattern.test(code) ? code : null;
  } catch {
    return null;
  }
}

export function captureClaimLink() {
  const { pathname, hash, search } = window.location;
  if (pathname !== '/camera-mode' || !hash.startsWith(prefix)) return;
  window.history.replaceState(window.history.state, '', pathname + search);
  const code = hash.slice(prefix.length);
  try {
    sessionStorage.removeItem(key);
    if (pattern.test(code))
      sessionStorage.setItem(
        key,
        JSON.stringify({ code, until: Date.now() + 300000 }),
      );
  } catch {
    // The owner can still type the code with storage disabled.
  }
}

export function pendingScan() {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      value &&
      typeof value === 'object' &&
      'code' in value &&
      typeof value.code === 'string' &&
      pattern.test(value.code) &&
      'until' in value &&
      typeof value.until === 'number' &&
      value.until > Date.now()
    )
      return value.code;
    sessionStorage.removeItem(key);
  } catch {
    return '';
  }
  return '';
}

export function forgetScan() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Storage unavailable. */
  }
}
