import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');

function fetchRequest(
  route: string,
  offline = false,
  destination = '',
  assets?: { cached?: Response; network: Response },
) {
  const origin = 'https://beacon.example';
  const respondWith = vi.fn();
  const fetch = offline
    ? vi.fn().mockRejectedValue(new TypeError('offline'))
    : vi.fn().mockResolvedValue(assets?.network ?? new Response('network'));
  const cacheMatch = vi
    .fn()
    .mockResolvedValue(assets ? assets.cached : new Response('cached shell'));
  const cache = {
    delete: vi.fn().mockResolvedValue(true),
    put: vi.fn().mockResolvedValue(undefined),
    keys: vi.fn().mockResolvedValue([]),
  };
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
      method: 'GET',
      mode: destination ? 'no-cors' : 'navigate',
      destination,
    },
    respondWith,
  });
  return { fetch, cacheMatch, respondWith, cache };
}

describe('service worker capability links', () => {
  it.each([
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
    expect(cacheMatch).toHaveBeenCalledWith('/');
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
    expect(cacheMatch).toHaveBeenCalledWith('/theme.js');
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
  const route = '/assets/MotionEventList-synthetic.js';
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
