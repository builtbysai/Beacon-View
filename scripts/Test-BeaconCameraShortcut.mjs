import { chromium } from 'playwright';
import { routes, cameras } from './qa-fixtures.mjs';
import assert from 'node:assert/strict';
const id = (cameras[0].id = '12345678-abcd-4567-8123-0123456789ab');
const base = 'https://viewer.test',
  url = base + '/cameras/' + id;
// Run from the repository root after building the web viewer. All requests are intercepted.
let state = 'owner';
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
      if (path === '/api/auth/google') {
        state = 'owner';
        return r.fulfill({
          status: 302,
          headers: { location: base + '/' },
          body: '',
        });
      }
      if (path === '/api/auth/login') {
        state = 'owner';
        return r.fulfill({ json: {} });
      }
      if (path === '/api/auth/me')
        return r.fulfill(
          state === 'out'
            ? { status: 401, json: { error: 'Unauthorized' } }
            : {
                json: {
                  ...routes[path],
                  household: {
                    id: 'h',
                    role: state === 'wrong' ? 'invalid' : 'owner',
                  },
                },
              },
        );
      if (path === '/api/cameras')
        return r.fulfill({
          json: { cameras: state === 'missing' ? cameras.slice(1) : cameras },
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
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value) => {
          globalThis.__copiedShortcut = value;
        },
      },
    });
    if (navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new Error('Synthetic media disabled'));
  });
  for (const path of ['/cameras', '/']) {
    await p.goto(base + path);
    await p
      .getByRole('button', { name: /Hallway.*options/ })
      .first()
      .click();
    const item = p.getByRole('menuitem', { name: 'Desktop shortcut' });
    if (path === '/') {
      await p.keyboard.press('Home');
      for (
        let i = 0;
        i < 10 &&
        !(await item.evaluate((el) => el === el.ownerDocument.activeElement));
        i++
      )
        await p.keyboard.press('ArrowDown');
      await p.keyboard.press('Enter');
    } else await item.click();
    const dialog = p.getByRole('dialog', { name: 'Desktop shortcut' });
    await dialog.waitFor();
    const link = dialog.locator('a.camera-shortcut-link');
    assert.equal(await link.getAttribute('href'), url);
    assert.equal(await link.getAttribute('draggable'), 'true');
    await dialog.getByRole('button', { name: 'Copy link' }).click();
    await dialog.getByText('Link copied.').waitFor();
    assert.equal(await p.evaluate(() => globalThis.__copiedShortcut), url);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await dialog.waitFor({ state: 'hidden' });
    console.log(path, 'desktop link verified');
  }
  for (const scenario of ['owner', 'missing', 'wrong', 'out']) {
    state = scenario;
    await p.goto(url);
    if (state === 'out') {
      await p.getByText('Sign in to open this camera.').waitFor();
      await p.locator('#email').fill('fixture@example.test');
      await p.locator('#password').fill('synthetic-only');
      await p.locator('#password').press('Enter');
    }
    await p
      .getByText(
        state === 'wrong'
          ? /household|access to a home/i
          : state === 'missing'
            ? /Camera unavailable/
            : 'Hallway phone',
        { exact: state === 'owner' },
      )
      .first()
      .waitFor();
    console.log(scenario);
    assert.equal(p.url(), url);
    const listen = p.getByRole('button', { name: 'Listen', exact: true });
    if (scenario === 'owner' || scenario === 'out') await listen.waitFor();
    else assert.equal(await listen.count(), 0);
  }
  state = 'out';
  await p.goto(url);
  await p.getByRole('link', { name: 'Continue with Google' }).click();
  await p.getByRole('button', { name: 'Listen', exact: true }).waitFor();
  assert.equal(p.url(), url);
  assert.equal(
    await p.evaluate(() =>
      sessionStorage.getItem('beacon.camera-shortcut-return.v1'),
    ),
    null,
  );
  console.log('synthetic Google callback restored direct camera');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
