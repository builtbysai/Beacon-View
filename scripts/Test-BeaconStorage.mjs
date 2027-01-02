import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-background-networking'],
});
const unexpected = [];
try {
  for (const width of [320, 390, 1366])
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        colorScheme,
        serviceWorkers: 'block',
      });
      let role = 'owner',
        days = 30,
        writes = 0;
      let drive = {
        configured: true,
        connected: true,
        recordingsConnected: true,
        providerEmail: 'synthetic-long-address@example.invalid',
        updatedAt: null,
      };
      await page.route('**/*', (r) => {
        const u = new URL(r.request().url());
        if (u.origin !== 'http://localhost') return r.abort();
        if (u.pathname.startsWith('/api/')) {
          if (
            u.pathname === '/api/motion-retention' &&
            r.request().method() === 'PUT'
          ) {
            days = r.request().postDataJSON().days;
            writes++;
            return r.fulfill({ json: { days } });
          }
          if (r.request().method() !== 'GET') unexpected.push(u.pathname);
          const fixtures = {
            '/api/auth/me': {
              user: { id: 'synthetic', email: 'test@example.invalid' },
              household: { id: 'h', role },
            },
            '/api/cameras': { cameras: [] },
            '/api/devices': { devices: [] },
            '/api/account/households': { households: [] },
            '/api/household/sharing': { invitations: [], members: [] },
            '/api/household/guest-links': { guestLinks: [] },
            '/api/notification-preferences': { preferences: [] },
            '/api/motion-retention': { days },
            '/api/drive/status': drive,
            '/api/account/sessions': { sessions: [] },
            '/api/access-history': { events: [] },
          };
          return r.fulfill({ json: fixtures[u.pathname] ?? {} });
        }
        const path =
          'apps/web-viewer/dist' +
          (u.pathname.includes('.') ? u.pathname : '/index.html');
        return fs.existsSync(path) ? r.fulfill({ path }) : r.abort();
      });
      page.on('pageerror', (e) => unexpected.push(e.message));
      await page.routeWebSocket('**/*', () => {});
      await page.exposeFunction('reportPrompt', () =>
        unexpected.push('permission'),
      );
      await page.addInitScript(() => {
        globalThis.localStorage.setItem('beacon.splash.seen.v1', 'true');
        globalThis.Notification.requestPermission =
          globalThis.navigator.geolocation.getCurrentPosition = () =>
            globalThis.reportPrompt();
        globalThis.navigator.mediaDevices.getUserMedia = () =>
          globalThis.reportPrompt();
      });
      const openStorage = async () => {
        await page.goto('http://localhost/settings');
        await page
          .getByRole('link', { name: 'Data & storage', exact: true })
          .click();
        await page.getByText('Google Drive', { exact: true }).waitFor();
      };
      const report = () =>
        page.getByRole('region', { name: 'Recording storage' });
      await openStorage();
      const duration = page.getByRole('combobox', {
        name: 'Keep motion history for',
      });
      await duration.waitFor();
      assert.equal(await duration.inputValue(), '30');
      await page.getByText(/Clip uploads allowed/).waitFor();
      assert.equal(await report().getByRole('link').count(), 0);
      const bounds = await report().boundingBox();
      assert.ok(
        bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
      );
      await duration.selectOption('7');
      await page.getByText('Duration saved.').waitFor();
      assert.equal(await duration.inputValue(), '7');
      assert.equal(writes, 1);
      drive = { ...drive, recordingsConnected: false };
      await openStorage();
      await page.getByRole('link', { name: 'Grant access' }).waitFor();
      drive = {
        ...drive,
        connected: false,
        expired: true,
        providerEmail: null,
      };
      await openStorage();
      await page.getByRole('link', { name: 'Reconnect' }).waitFor();
      assert.equal(
        await report().getByRole('button', { name: 'Verify' }).count(),
        0,
      );
      drive = { ...drive, expired: false, configured: false };
      role = 'viewer';
      await openStorage();
      await page.getByText('Unavailable', { exact: true }).waitFor();
      assert.equal(
        await page
          .getByRole('combobox', { name: 'Keep motion history for' })
          .count(),
        0,
      );
      assert.equal(await report().getByRole('link').count(), 0);
      await page.close();
    }
  assert.deepEqual(unexpected, []);
  console.log(
    'Data and storage synthetic layout, duration and permission states passed',
  );
} finally {
  await browser.close();
}
