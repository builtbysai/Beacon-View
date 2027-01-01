import { chromium } from 'playwright';
import { routes, cameras } from './qa-fixtures.mjs';
import assert from 'node:assert/strict';

const base = 'https://viewer.test';
// Run from the repository root after building the web viewer. All requests are intercepted.
let state = 'owner';
const offline = cameras[3];
const disabled = { ...cameras[1], enabled: false };
let inventory = [
  cameras[0],
  cameras[2],
  offline,
  { ...offline, id: 'front' },
  disabled,
];
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-background-networking'],
});
try {
  const p = await browser.newPage({ serviceWorkers: 'block' });
  p.setDefaultTimeout(4500);
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url()),
      path = u.pathname;
    if (u.origin !== base) return r.abort();
    if (path.startsWith('/api/')) {
      if (path === '/api/auth/me')
        return r.fulfill({
          json: {
            user: { ...routes[path].user, id: state },
            household: state === 'missing' ? null : { id: 'h', role: state },
          },
        });
      if (path === '/api/cameras')
        return r.fulfill({ json: { cameras: inventory } });
      if (path === '/api/devices')
        return r.fulfill({
          json: {
            devices: routes[path].devices
              .filter((device) =>
                inventory.some((camera) => camera.deviceId === device.id),
              )
              .map((device) => ({
                ...device,
                batteryPercent: 1,
                healthReportedAt: '2001-01-01T00:00:00Z',
              })),
          },
        });
      return r.fulfill({ json: routes[path] || {} });
    }
    if (/^\/assets\/[\w.-]+$/.test(path))
      return r.fulfill({ path: 'apps/web-viewer/dist' + path });
    if (r.request().isNavigationRequest())
      return r.fulfill({ path: 'apps/web-viewer/dist/index.html' });
    return r.abort();
  });
  await p.routeWebSocket(/.*/, (ws) => ws.close());
  await p.addInitScript(() => {
    if (navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new Error('Synthetic media disabled'));
  });
  const bar = p.locator('.home-statusbar');
  for (const [width, height, stateRole] of [
    [320, 568, 'owner'],
    [1280, 800, 'admin'],
  ]) {
    state = stateRole;
    await p.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await p.emulateMedia({ colorScheme: theme });
      await p.goto(base + '/');
      await bar.waitFor();
      await p.evaluate((t) => {
        globalThis.document.documentElement.dataset.theme = t;
      }, theme);
      assert.match(await bar.innerText(), /2 cameras need attention/);
      assert.ok(
        await p.evaluate(
          () =>
            globalThis.document.documentElement.scrollWidth <=
            globalThis.innerWidth,
        ),
      );
      const review = bar.getByRole('button');
      await review.focus();
      await review.press('Enter');
      await p
        .getByRole('radio', { name: 'Need attention', checked: true })
        .waitFor();
      await p.getByText('2 of 4 cameras shown').waitFor({ state: 'attached' });
      assert.equal(new URL(p.url()).search, '?availability=attention');
      await p.goBack();
      await bar.waitFor();
    }
  }
  for (const role of ['viewer', 'guest', 'invalid', 'missing']) {
    state = role;
    await p.goto(base + '/');
    await p
      .getByText(/household could not|Favorites/i)
      .first()
      .waitFor();
    assert.equal(await bar.count(), 0);
  }
  state = 'owner';
  inventory = [
    cameras[0],
    cameras[2],
    {
      ...offline,
      online: undefined,
      lastSeenAt: null,
      deviceId: 'unknown',
      id: 'unknown',
    },
    offline,
  ];
  await p.goto(base + '/');
  await bar.getByText(/Garage phone needs attention/).waitFor();
  state = 'admin';
  inventory = [
    { ...cameras[0], lastSeenAt: '2001-01-01T00:00:00Z' },
    cameras[2],
  ];
  await p.evaluate(() => globalThis.dispatchEvent(new Event('focus')));
  await p.getByText(/1 of 2 cameras/).waitFor();
  await bar.waitFor({ state: 'detached' });
  assert.equal(await bar.count(), 0);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
