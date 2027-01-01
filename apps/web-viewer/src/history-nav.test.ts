import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  goBack,
  pushRoute,
  replaceRoute,
  restoreOffset,
  rememberOffset,
} from './history-nav';

afterEach(() => {
  window.history.replaceState({}, '', '/');
});

describe('history-nav', () => {
  it('keeps only the viewport position on a history entry and preserves existing metadata', async () => {
    const host = document.createElement('main');
    host.id = 'main-content';
    document.body.append(host);
    try {
      window.history.replaceState(
        { beaconDepth: 1, marker: 'existing' },
        '',
        '/events?view=clips',
      );
      host.scrollTop = 380;
      pushRoute('/settings');
      expect(
        (history.state as { beaconScroll?: number }).beaconScroll,
      ).toBeUndefined();
      restoreOffset(host)();
      expect(host.scrollTop).toBe(0);
      window.history.back();
      await vi.waitFor(() => expect(location.search).toBe('?view=clips'));
      expect(history.state).toEqual({
        beaconDepth: 1,
        marker: 'existing',
        beaconScroll: 380,
      });
      restoreOffset(host)();
      expect(host.scrollTop).toBe(380);
      host.scrollTop = -42;
      rememberOffset();
      expect((history.state as { beaconScroll?: number }).beaconScroll).toBe(0);
    } finally {
      host.remove();
    }
  });
  it('ignores invalid offset data on a bookmark', () => {
    const host = document.createElement('main');
    for (const invalid of ['100', -1, Infinity, {}, 1.4]) {
      host.scrollTop = 41;
      restoreOffset(host, invalid)();
      expect(host.scrollTop).toBe(0);
    }
  });
  it('goes back through real browser history once something has been pushed', async () => {
    pushRoute('/cameras');
    pushRoute('/cameras/camera-1');
    expect(window.location.pathname).toBe('/cameras/camera-1');

    const fallback = vi.fn();
    goBack(fallback);
    await vi.waitFor(() => expect(window.location.pathname).toBe('/cameras'));
    expect(fallback).not.toHaveBeenCalled();
  });

  it('falls back instead of leaving the app when there is nothing to go back to', () => {
    // Simulates a fresh tab landing directly on a deep link: no in-app
    // history behind the current entry.
    window.history.replaceState({}, '', '/cameras/camera-1');

    const fallback = vi.fn();
    goBack(fallback);
    expect(fallback).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe('/cameras/camera-1');
  });

  it('carries the depth forward across a replace so a later goBack still works', async () => {
    pushRoute('/cameras');
    replaceRoute('/cameras/camera-1');
    expect(window.location.pathname).toBe('/cameras/camera-1');

    const fallback = vi.fn();
    goBack(fallback);
    await vi.waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(fallback).not.toHaveBeenCalled();
  });
});
