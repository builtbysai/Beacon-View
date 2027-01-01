interface BeaconHistoryState {
  beaconDepth?: number;
  beaconScroll?: number;
}

// How deep the current entry sits in *this tab's* in-app navigation --
// separate from window.history.length, which also counts whatever the user
// visited before this app. Read straight from the current entry's own
// state every time, so it's correct even after a hard reload deep in the
// app, not just within one page's lifetime.
function currentDepth(): number {
  return (window.history.state as BeaconHistoryState | null)?.beaconDepth ?? 0;
}

/** The responsive document route scrolls the viewport instead of the workspace.
 * Resolve the actual scroll container at navigation and modal boundaries. */
export function scrollHostFor(host: HTMLElement): HTMLElement {
  if (
    host.closest('.app-shell-document') &&
    getComputedStyle(host).overflowY === 'visible' &&
    document.scrollingElement instanceof HTMLElement
  ) {
    return document.scrollingElement;
  }
  return host;
}

// Store a position on the exact history entry. Never persist user, camera,
// recording or search data in a global preference.
export function rememberOffset() {
  const main = document.getElementById('main-content');
  const host = main && scrollHostFor(main);
  if (!host || !Number.isFinite(host.scrollTop)) return;
  const state = window.history.state as BeaconHistoryState | null;
  try {
    window.history.replaceState(
      { ...state, beaconScroll: Math.max(0, Math.round(host.scrollTop)) },
      '',
    );
  } catch {
    /* Restricted webviews may reject history updates. Navigation still works. */
  }
}

export function currentOffset() {
  const value = (window.history.state as BeaconHistoryState | null)
    ?.beaconScroll;
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : 0;
}

export function restoreOffset(
  host: HTMLElement,
  value: unknown = currentOffset(),
) {
  const offset =
    typeof value === 'number' && Number.isSafeInteger(value) && value > 0
      ? value
      : 0;
  const scrollHost = scrollHostFor(host);
  let closed = false;
  const apply = () => {
    if (closed) return;
    scrollHost.scrollTop = offset;
    if (scrollHost.scrollTop >= offset - 1) stop();
  };
  function stop() {
    closed = true;
    resize?.disconnect();
    window.clearTimeout(deadline);
    host.removeEventListener('pointerdown', stop);
    host.removeEventListener('wheel', stop);
    host.removeEventListener('keydown', stop);
    host.removeEventListener('touchstart', stop);
  }
  const resize =
    typeof ResizeObserver === 'function' ? new ResizeObserver(apply) : null;
  const deadline = window.setTimeout(stop, 2000);
  for (const child of Array.from(host.children)) resize?.observe(child);
  host.addEventListener('pointerdown', stop);
  host.addEventListener('wheel', stop, { passive: true });
  host.addEventListener('keydown', stop);
  host.addEventListener('touchstart', stop, { passive: true });
  apply();
  return stop;
}

/** Pushes a new in-app route, one step deeper than the current one. Use for
 * any navigation that should be a distinct "place" the user can return to
 * (opening a camera, switching pages, switching a settings section). */
export function pushRoute(url: string): void {
  rememberOffset();
  window.history.pushState({ beaconDepth: currentDepth() + 1 }, '', url);
}

/** Replaces the current entry without adding a new one -- for normalizing
 * the current URL (redirects, cleanup) rather than moving somewhere new.
 * Carries the depth forward so it isn't lost from the replaced entry. */
export function replaceRoute(url: string): void {
  window.history.replaceState({ beaconDepth: currentDepth() }, '', url);
}

/** Goes back to wherever the user actually came from, when this tab's own
 * navigation has somewhere to go back to. Falls back instead of letting the
 * browser carry the user out of the app entirely -- the gap a plain
 * `history.back()` leaves open for a bookmarked or freshly opened deep
 * link with no in-app history behind it. */
export function goBack(fallback: () => void): void {
  if (currentDepth() > 0) window.history.back();
  else fallback();
}
