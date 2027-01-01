import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');

function fetchRequest(route: string, offline = false, destination = '') {
  const origin = 'https://beacon.example';
  const respondWith = vi.fn();
  const fetch = offline
    ? vi.fn().mockRejectedValue(new TypeError('offline'))
    : vi.fn().mockResolvedValue(new Response('network'));
  const cacheMatch = vi.fn().mockResolvedValue(new Response('cached shell'));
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
    caches: { match: cacheMatch },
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
  return { fetch, cacheMatch, respondWith };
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
