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
  await p.addInitScript(() => {
    localStorage.setItem('beacon.splash.seen.v1', 'true');
    navigator.mediaDevices.getUserMedia = () => {
      throw Error('media');
    };
  });
  await p.routeWebSocket('**/*', () => {});
  p.setDefaultTimeout(3000);
  const click = (t) => p.getByText(t, { exact: true }).click();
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
      await p.locator('.home-tour').waitFor();
      for (const t of ['Watch here', 'Next', 'Next', 'Done']) {
        assert.ok(
          await p.evaluate(
            () =>
              globalThis.document.documentElement.scrollWidth <=
              globalThis.innerWidth,
          ),
          String(width) + t,
        );
        await click(t);
      }
      await click('Quick tour');
      await click('Skip');
      await p.reload();
      await p.getByText('Add your first device').waitFor();
    }
  role = 'viewer';
  id = 'viewer';
  await p.reload();
  await click('Skip');
  await click('Quick tour');
  await click('Next');
  assert.deepEqual(unexpected, []);
  role = 'owner';
  id = 'pending';
  devices = [{ id: 'device', name: 'Pending' }];
  await p.reload();
  await p.getByText('View pending devices').waitFor();
  await click('Quick tour');
  await p.getByText('Finish connecting your device').waitFor();
  devices = [];
  id = 'deep';
  await p.goto('http://localhost/camera-mode');
  await p.getByText('Another device', { exact: true }).waitFor();
  await p.evaluate(() => {
    globalThis.history.pushState({}, '', '/');
    globalThis.dispatchEvent(new globalThis.PopStateEvent('popstate'));
  });
  await p.getByText('Add your first device').waitFor();
  await click('Quick tour');
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Enter');
  await p.getByText('Add your first device').waitFor();
  assert.deepEqual(unexpected, []);
} finally {
  await b.close();
}
