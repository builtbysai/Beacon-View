import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const unexpected = [];
const b = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-background-networking'],
});
try {
  const p = await b.newPage({ serviceWorkers: 'block' });
  p.on('pageerror', (error) => unexpected.push(error.message));
  let role = 'owner',
    id = 'a',
    devices = [];
  await p.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== 'http://localhost') return r.abort();
    if (u.pathname.startsWith('/api/')) {
      const data = {
        '/api/auth/me': {
          user: { id, email: 'test@example.invalid' },
          household: { id: 'h', role },
        },
        '/api/cameras': { cameras: [] },
        '/api/devices': { devices },
        '/api/drive/status': { connected: false, configured: true },
      };
      if (!data[u.pathname] || r.request().method() !== 'GET')
        unexpected.push(u.pathname);
      return r.fulfill({ json: data[u.pathname] ?? {} });
    }
    const path =
      'apps/web-viewer/dist' +
      (u.pathname.includes('.') ? u.pathname : '/index.html');
    return fs.existsSync(path) ? r.fulfill({ path }) : r.abort();
  });
  await p.exposeFunction('reportPrompt', () => unexpected.push('permission'));
  await p.addInitScript(() => {
    globalThis.Notification.requestPermission =
      globalThis.navigator.geolocation.getCurrentPosition = () =>
        globalThis.reportPrompt();

    localStorage.setItem('beacon.splash.seen.v1', 'true');
    navigator.mediaDevices.getUserMedia = () => {
      return globalThis.reportPrompt();
    };
  });
  await p.routeWebSocket('**/*', () => {});
  const checkHome = async () => {
    assert.equal(await p.locator('.home-tour').count(), 0);
    assert.equal(
      await p
        .getByText(/Quick tour|Show setup guide|Skip setup guide/i)
        .count(),
      0,
    );
  };
  p.setDefaultTimeout(3000);

  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
    [640, 320],
    [195, 422],
  ])
    for (const colorScheme of ['light', 'dark']) {
      await p.setViewportSize({ width, height });
      await p.emulateMedia({ colorScheme });
      id = width + colorScheme;
      await p.goto('http://localhost/');
      await p.getByText('Add your first device').waitFor();
      assert.ok(
        await p.evaluate(
          () =>
            globalThis.document.documentElement.scrollWidth <=
            globalThis.innerWidth,
        ),
        String(width),
      );
      await p.reload();
      await p.getByText('Add your first device').waitFor();
      await checkHome();
    }
  role = 'viewer';
  id = 'viewer';
  await p.reload();
  await p.getByText('No cameras shared with you yet').waitFor();
  await checkHome();
  role = 'owner';
  id = 'pending';
  devices = [{ id: 'device', name: 'Pending' }];
  await p.reload();
  await p.getByText('View pending devices').waitFor();
  await checkHome();
  devices = [];
  id = 'deep';
  await p.goto('http://localhost/camera-mode');
  await p.getByText('Another device', { exact: true }).waitFor();
  await p.evaluate(() => {
    globalThis.history.pushState({}, '', '/');
    globalThis.dispatchEvent(new globalThis.PopStateEvent('popstate'));
  });
  await p.getByText('Add your first device').waitFor();
  assert.deepEqual(unexpected, []);
} finally {
  await b.close();
}
