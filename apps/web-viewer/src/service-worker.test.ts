import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');

function fetchRequest(
  route: string,
  offline = false,
  destination = '',
  assets?: { cached?: Response; network: Response; cacheUnavailable?: boolean },
) {
  const origin = 'https://beacon.example';
  const respondWith = vi.fn();
  const fetch = offline
    ? vi.fn().mockRejectedValue(new TypeError('offline'))
    : vi.fn().mockResolvedValue(assets?.network ?? new Response('network'));
  const cacheMatch = vi
    .fn()
    .mockResolvedValue(assets ? assets.cached : new Response('cached shell'));
  if (assets?.cacheUnavailable)
    cacheMatch.mockRejectedValue(new Error('storage unavailable'));
  const cache = {
    delete: vi.fn().mockResolvedValue(true),
    put: vi.fn().mockResolvedValue(undefined),
    keys: vi.fn().mockResolvedValue([]),
  };
  const waitUntil = vi.fn();
  const listeners = new Map<string, (event: unknown) => void>();
  runInNewContext(source, {
    self: {
      location: { origin },
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        listeners.set(type, listener),
    },
    URL,
    Response,
    fetch,
    caches: { match: cacheMatch, open: vi.fn().mockResolvedValue(cache) },
  });
  listeners.get('fetch')?.({
    request: {
      url: origin + route,
      headers: new Headers(),
      method: 'GET',
      mode: destination ? 'no-cors' : 'navigate',
      destination,
    },
    waitUntil,
    respondWith,
  });
  return { fetch, cacheMatch, respondWith, cache, waitUntil };
}

describe('service worker capability links', () => {
  it.each([
    '/pair?code=',
    '/camera-mode/setup?code=',
    '/join?token=',
    '/auth/desktop/complete',
    '/account/reset-password?token=',
    '/account/verify-email?token=',
    '/g/synthetic-capability',
    '/g/synthetic-capability?cast=1',
    '/api/guest/cameras',
    '/shared/synthetic-capability',
    '/api/shared-recordings/synthetic-capability',
    '/api/shared-recordings/synthetic-capability/playback',
  ])('leaves %s to the browser/network', (path) => {
    const { fetch, cacheMatch, respondWith } = fetchRequest(path);
    expect(respondWith).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(cacheMatch).not.toHaveBeenCalled();
  });

  it('still provides the ordinary navigation fallback', async () => {
    const { fetch, cacheMatch, respondWith } = fetchRequest('/settings', true);
    expect(fetch).toHaveBeenCalledOnce();
    expect(respondWith).toHaveBeenCalledOnce();
    const result = (await respondWith.mock.calls[0]?.[0]) as Response;
    expect(cacheMatch).toHaveBeenCalledWith('/', {
      cacheName: 'beacon-shell-v1',
    });
    expect(await result.text()).toBe('cached shell');
  });
});

describe('static theme bootstrap', () => {
  it('prefers the current script online', async () => {
    const { fetch, cacheMatch, respondWith } = fetchRequest(
      '/theme.js',
      false,
      'script',
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(cacheMatch).not.toHaveBeenCalled();
    const result = (await respondWith.mock.calls[0]?.[0]) as Response;
    expect(await result.text()).toBe('network');
  });

  it('restores the precached script when offline', async () => {
    const { fetch, cacheMatch, respondWith } = fetchRequest(
      '/theme.js',
      true,
      'script',
    );
    expect(fetch).toHaveBeenCalledOnce();
    const result = (await respondWith.mock.calls[0]?.[0]) as Response;
    expect(cacheMatch).toHaveBeenCalledWith('/theme.js', {
      cacheName: 'beacon-shell-v1',
    });
    expect(await result.text()).toBe('cached shell');
  });

  it('does not intercept arbitrary query variants or unrelated scripts', () => {
    for (const route of ['/theme.js?token=synthetic', '/other.js']) {
      const { fetch, cacheMatch, respondWith } = fetchRequest(
        route,
        true,
        'script',
      );
      expect(fetch).not.toHaveBeenCalled();
      expect(cacheMatch).not.toHaveBeenCalled();
      expect(respondWith).not.toHaveBeenCalled();
    }
  });
});

describe('hashed asset recovery', () => {
  const route = '/assets/MotionEventList-testOnly.js';
  it('leaves query variants outside the static cache', () => {
    const { respondWith, cacheMatch } = fetchRequest(
      route + '?variant',
      false,
      'script',
    );
    expect(respondWith).not.toHaveBeenCalled();
    expect(cacheMatch).not.toHaveBeenCalled();
  });

  it.each([
    { 'content-type': 'application/json' },
    { 'content-type': 'text/javascript', 'cache-control': 'private, No-Store' },
  ] as HeadersInit[])(
    'discards ineligible cached and fresh responses',
    async (headers) => {
      const { cache, respondWith } = fetchRequest(route, false, 'script', {
        cached: new Response('old', { headers }),
        network: new Response('fresh', { headers }),
      });
      const result = (await respondWith.mock.calls[0]![0]) as Response;
      expect(await result.text()).toBe('fresh');
      expect(cache.delete).toHaveBeenCalledOnce();
      expect(cache.put).not.toHaveBeenCalled();
    },
  );

  it('returns the network asset after cache lookup or cleanup fails', async () => {
    const network = () =>
      new Response('fresh', { headers: { 'content-type': 'text/javascript' } });
    const lookup = fetchRequest(route, false, 'script', {
      network: network(),
      cacheUnavailable: true,
    });
    expect(
      await ((await lookup.respondWith.mock.calls[0]![0]) as Response).text(),
    ).toBe('fresh');
    // The fetch handler starts the cache read synchronously; verify cleanup
    // rejection separately using an ineligible existing response.
    const cleanup = fetchRequest(route, false, 'script', {
      cached: new Response('old'),
      network: network(),
    });
    cleanup.cache.delete.mockRejectedValueOnce(new Error('quota'));
    const result = (await cleanup.respondWith.mock.calls[0]![0]) as Response;
    expect(await result.text()).toBe('fresh');
  });
  it('keeps the public logo usable when storage is full', async () => {
    const { cache, respondWith, waitUntil } = fetchRequest(
      '/icons/icon-192.png',
      false,
      'image',
      {
        network: new Response('logo', {
          headers: { 'content-type': 'image/png' },
        }),
      },
    );
    cache.put.mockRejectedValueOnce(new Error('quota'));
    const result = (await respondWith.mock.calls[0]![0]) as Response;
    expect(await result.text()).toBe('logo');
    expect(waitUntil).toHaveBeenCalledOnce();
    await waitUntil.mock.calls[0]![0];
    expect(cache.put).toHaveBeenCalledOnce();
  });

  it('evicts an earlier cached HTML shell and uses the real script', async () => {
    const { fetch, cache, respondWith } = fetchRequest(route, false, 'script', {
      cached: new Response('<html>shell</html>', {
        headers: { 'content-type': 'text/html' },
      }),
      network: new Response('export {}', {
        headers: { 'content-type': 'text/javascript' },
      }),
    });
    const response = (await respondWith.mock.calls[0]![0]) as Response;
    expect(await response.text()).toBe('export {}');
    expect(cache.delete).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(cache.put).toHaveBeenCalledOnce());
  });
  it.each([200, 404])(
    'never caches an HTML asset response (%s)',
    async (status) => {
      const { cache, respondWith } = fetchRequest(route, false, 'script', {
        network: new Response('<html>missing</html>', {
          status,
          headers: { 'content-type': 'text/html' },
        }),
      });
      await respondWith.mock.calls[0]![0];
      expect(cache.put).not.toHaveBeenCalled();
    },
  );
  it('retains already cached JavaScript for an older tab', async () => {
    const { fetch, respondWith } = fetchRequest(route, true, 'script', {
      cached: new Response('export {}', {
        headers: { 'content-type': 'text/javascript' },
      }),
      network: new Response('unused'),
    });
    const response = (await respondWith.mock.calls[0]![0]) as Response;
    expect(await response.text()).toBe('export {}');
    expect(fetch).not.toHaveBeenCalled();
  });
});
