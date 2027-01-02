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
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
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
function usableAsset(response) {
  return (
    response &&
    response.ok &&
    !/\btext\/html\b/i.test(response.headers.get('content-type') || '')
  );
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
  // Its server response sets a stricter referrer policy and no-store.
  if (url.pathname.startsWith('/shared/') || url.pathname.startsWith('/g/'))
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
        caches.match('/theme.js').then((cached) => cached ?? Response.error()),
      ),
    );
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match('/').then((cached) => cached ?? Response.error()),
      ),
    );
    return;
  }

  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/')
  ) {
    event.respondWith(
      caches.match(request).then(async (cached) => {
        if (usableAsset(cached)) return cached;
        if (cached) {
          const cache = await caches.open(CACHE_VERSION);
          await cache.delete(request);
        }
        const response = await fetch(request);
        if (usableAsset(response)) {
          const copy = response.clone();
          void caches
            .open(CACHE_VERSION)
            .then((cache) =>
              cache.put(request, copy).then(() => trimAssets(cache)),
            );
        }
        return response;
      }),
    );
  }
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
