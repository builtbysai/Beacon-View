import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// All data is synthetic; intercept every request including websocket connections.
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-background-networking'],
});
const unexpected = [];
try {
  for (const [width, height] of [
    [320, 640],
    [390, 844],
    [1280, 800],
  ]) {
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({
        viewport: { width, height },
        colorScheme,
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
      });
      let role = 'owner';
      let id = 'fresh-' + width + colorScheme;
      let devices = [];
      await page.route('**/*', (r) => {
        const u = new URL(r.request().url());
        if (u.origin !== 'http://localhost') return r.abort();
        if (u.pathname.startsWith('/api/')) {
          if (r.request().method() !== 'GET') unexpected.push(u.pathname);
          const data = {
            '/api/auth/me': {
              user: { id, email: 'test@example.invalid' },
              household: { id: 'synthetic', role },
            },
            '/api/cameras': { cameras: [] },
            '/api/devices': { devices },
            '/api/drive/status': { connected: false, configured: true },
            '/api/account/households': { households: [] },
            '/api/household/sharing': { invitations: [], members: [] },
            '/api/household/guest-links': { guestLinks: [] },
            '/api/notification-preferences': { preferences: [] },
            '/api/motion-retention': { days: 30 },
            '/api/account/sessions': { sessions: [] },
            '/api/access-history': { events: [] },
          };
          return r.fulfill({ json: data[u.pathname] ?? {} });
        }
        const path =
          'apps/web-viewer/dist' +
          (u.pathname.includes('.') ? u.pathname : '/index.html');
        return fs.existsSync(path) ? r.fulfill({ path }) : r.abort();
      });
      page.on('pageerror', (e) => unexpected.push(e.message));
      await page.exposeFunction('reportPrompt', () =>
        unexpected.push('permission'),
      );
      await page.addInitScript(() => {
        globalThis.Notification.requestPermission =
          globalThis.navigator.geolocation.getCurrentPosition = () =>
            globalThis.reportPrompt();
        globalThis.navigator.mediaDevices.getUserMedia = () =>
          globalThis.reportPrompt();
        globalThis.localStorage.setItem('beacon.splash.seen.v1', 'true');
      });
      await page.routeWebSocket('**/*', () => {});
      await page.goto('http://localhost/');
      const tour = page.locator('dialog.walk[open]');
      await tour.waitFor();
      assert.equal(await page.getByText('Add your first device').count(), 1);
      let seen = 0;
      while (await tour.count()) {
        const card = await tour.locator('.walk-panel').boundingBox();
        const anchor = await tour.locator('.walk-frame').boundingBox();
        assert.ok(
          card &&
            anchor &&
            card.x >= 0 &&
            card.y >= 0 &&
            card.x + card.width <= width + 1 &&
            card.y + card.height <= height + 1,
          `out of viewport ${width} ${colorScheme}`,
        );
        const next = tour.getByRole('button', { name: /^(Next|Finish)$/ });
        await next.click();
        seen++;
        assert.ok(seen <= 7);
      }
      assert.ok(seen >= 4);
      await page.reload();
      await page.getByText('Add your first device').waitFor();
      assert.equal(await tour.count(), 0);
      if (width < 768)
        await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('button', { name: 'Show me around' }).click();
      await tour.waitFor();
      await page.keyboard.press('Escape');
      await tour.waitFor({ state: 'detached' });
      // No automatic opening for pending device or a direct deep link.
      devices = [{ id: 'pending', name: 'Pending' }];
      id = 'pending-' + width + colorScheme;
      await page.reload();
      await page.getByText('View pending devices').waitFor();
      assert.equal(await tour.count(), 0);
      devices = [];
      role = 'viewer';
      id = 'viewer-' + width + colorScheme;
      await page.reload();
      await tour.waitFor();
      assert.equal(await page.locator('[data-walk="setup"]').count(), 0);
      await tour.getByRole('button', { name: 'Skip' }).click();
      await tour.waitFor({ state: 'detached' });
      role = 'owner';
      id = 'deep-' + width + colorScheme;
      await page.goto('http://localhost/camera-mode');
      await page.getByText('Another device', { exact: true }).waitFor();
      assert.equal(await tour.count(), 0);
      await page.close();
    }
  }
  assert.deepEqual(unexpected, []);
  console.log('Spotlight layout, replay, dismissal and privacy checks passed');
} finally {
  await browser.close();
}
