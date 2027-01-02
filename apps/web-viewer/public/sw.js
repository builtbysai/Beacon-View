// Beacon View service worker.
//
// Scope is deliberately narrow: this only makes the static app shell
// installable and resilient to a flaky connection. It must never cache
// or intercept anything that carries live camera state:
//   - /api/* (session cookies, live camera/device data)
//   - the /api/events WebSocket upgrade (not interceptable anyway)
//   - WebRTC signaling / media, which never goes through fetch()
const CACHE_VERSION = 'beacon-shell-v1';
// Hashed build assets accumulate across releases; keep only the newest.
const MAX_CACHED_ASSETS = 80;
const APP_SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/theme.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                /^beacon-shell-v[0-9]+$/.test(key) && key !== CACHE_VERSION,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => scrubShell().catch(() => {}))
      .then(() => self.clients.claim()),
  );
});

// Cache keys come back oldest first, so drop from the front.
function trimAssets(cache) {
  return cache.keys().then((keys) => {
    const assets = keys.filter((key) =>
      new URL(key.url).pathname.startsWith('/assets/'),
    );
    return Promise.all(
      assets
        .slice(0, Math.max(0, assets.length - MAX_CACHED_ASSETS))
        .map((key) => cache.delete(key)),
    );
  });
}

// An earlier release could return the HTML shell with a 200 for a missing
// hashed asset. Never reuse or cache that response as JavaScript/CSS/etc.
const staticTypes = {
  js: /^(?:application|text)\/javascript$/,
  css: /^text\/css$/,
  webp: /^image\/webp$/,
  woff2: /^font\/woff2$/,
  png: /^image\/png$/,
  svg: /^image\/svg\+xml$/,
};

function usableAsset(response, type) {
  if (!response || response.status !== 200 || response.redirected) return false;
  const policy = response.headers.get('cache-control') || '';
  const mime = response.headers.get('content-type') || '';
  return (
    !/\b(?:no-store|private)\b/i.test(policy) &&
    type.test(mime.split(';')[0].trim().toLowerCase())
  );
}

function shellMatch(key) {
  return caches.match(key, { cacheName: CACHE_VERSION }).catch(() => undefined);
}

function assetType(url) {
  if (url.origin !== self.location.origin || url.search || url.hash) return;
  const asset =
    /^\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(js|css|webp|woff2)$/.exec(
      url.pathname,
    );
  const icon =
    /^\/icons\/(?:(?:icon-(?:maskable-)?(?:192|512)|apple-touch-icon)\.(png)|icon-maskable\.(svg))$/.exec(
      url.pathname,
    );
  const extension = asset?.[1] || icon?.[1] || icon?.[2];
  return extension ? staticTypes[extension] : undefined;
}

// Preserve the offline shell and valid hashed entries, but remove entries
// that older workers should not have retained. Never touch other cache names.
async function scrubShell() {
  const cache = await caches.open(CACHE_VERSION);
  for (const key of await cache.keys()) {
    const url = new URL(key.url);
    if (
      url.origin === self.location.origin &&
      !url.search &&
      !url.hash &&
      APP_SHELL.includes(url.pathname)
    )
      continue;
    const type = assetType(url);
    const response = type ? await cache.match(key) : undefined;
    if (!type || !usableAsset(response, type)) await cache.delete(key);
  }
}
function isApiRequest(url) {
  return url.pathname.startsWith('/api/');
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isApiRequest(url)) return;
  // Do not replace a capability-bearing navigation with the offline app shell.
  // Guest and shared pages also rely on server privacy headers.
  if (
    url.pathname.startsWith('/shared/') ||
    url.pathname.startsWith('/g/') ||
    [
      '/pair',
      '/join',
      '/auth/desktop/complete',
      '/account/reset-password',
      '/account/verify-email',
    ].includes(url.pathname) ||
    (url.pathname === '/camera-mode/setup' && url.searchParams.has('code'))
  )
    return;

  // The same-origin theme bootstrap is part of the static shell. Prefer a
  // fresh script online; preserve the saved device theme on offline reloads.
  if (
    url.pathname === '/theme.js' &&
    !url.search &&
    request.destination === 'script'
  ) {
    event.respondWith(
      fetch(request).catch(() =>
        shellMatch('/theme.js').then((cached) => cached ?? Response.error()),
      ),
    );
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        shellMatch('/').then((cached) => cached ?? Response.error()),
      ),
    );
    return;
  }

  // Match the release asset inventory and the shipped public icons only.
  if (url.search || url.hash || request.headers.has('Authorization')) return;
  const type = assetType(url);
  if (!type) return;
  event.respondWith(
    shellMatch(request).then(async (cached) => {
      if (usableAsset(cached, type)) return cached;
      if (cached) {
        try {
          const cache = await caches.open(CACHE_VERSION);
          await cache.delete(request);
        } catch {
          // Cache cleanup failure must not block an online asset request.
        }
      }
      const response = await fetch(request);
      if (usableAsset(response, type)) {
        const copy = response.clone();
        event.waitUntil(
          caches
            .open(CACHE_VERSION)
            .then(async (cache) => {
              await cache.put(request, copy);
              await trimAssets(cache);
            })
            .catch(() => {
              // Storage is best effort. Keep the successful network response.
            }),
        );
      }
      return response;
    }),
  );
});

self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    return;
  }
  if (!payload || payload.version !== '1') return;
  const copy = {
    motion: 'Beacon detected activity.',
    offline: 'A Beacon camera needs attention.',
    recovered: 'A Beacon camera is back online.',
    health: 'A Beacon camera has a battery or heat warning.',
    security: 'A security event occurred on your Beacon account.',
  };
  if (!copy[payload.category]) return;
  const route = payload.route === 'settings' ? '/settings' : '/activity';
  // Opening an alert asks the server which camera it was about (ADR 0090);
  // the push itself carries only this opaque ID.
  const alertId = /^[A-Za-z0-9_-]{1,128}$/.test(String(payload.eventId || ''))
    ? String(payload.eventId)
    : '';
  event.waitUntil(
    self.registration.showNotification('Beacon', {
      body: copy[payload.category],
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: {
        route:
          route === '/activity' && alertId
            ? `${route}?alert=${alertId}`
            : route,
      },
      requireInteraction: payload.category === 'security',
      tag: `beacon-${String(payload.eventId || 'update')}`,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const route = event.notification.data?.route || '/activity';
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        const existing = clients.find(
          (client) => new URL(client.url).origin === self.location.origin,
        );
        if (existing) {
          existing.navigate(route);
          return existing.focus();
        }
        return self.clients.openWindow(route);
      }),
  );
});
