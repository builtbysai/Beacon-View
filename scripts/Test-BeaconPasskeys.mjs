// Run only against a dedicated local migrated PostgreSQL fixture and a built web app.
/* global document, innerWidth */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { parseConfig } from '../apps/backend/dist/config.js';
import { buildApp, createPostgresStore } from '../apps/backend/dist/app.js';
const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.BEACON_PLAYWRIGHT_MODULE || 'playwright',
);
const database = process.env.TEST_DATABASE_URL;
assert.ok(database, 'Set TEST_DATABASE_URL to a disposable local database');
const url = new URL(database);
assert.ok(
  ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    url.pathname.endsWith('_test') &&
    url.port &&
    url.port !== '5432' &&
    database !== process.env.DATABASE_URL,
  'Use a separate local test database and port',
);
const port = Number(process.env.BEACON_QA_PORT || 55128);
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
const origin = 'http://localhost:' + port;
const email = 'passkey-ui-' + randomUUID() + '@example.test',
  password = 'Fixture-only-' + randomUUID();
const config = parseConfig({
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: String(port),
  LOG_LEVEL: 'silent',
  DATABASE_URL: database,
  WEB_ORIGIN: origin,
  PUBLIC_BACKEND_ORIGIN: origin,
  SIGNALING_PUBLIC_URL: 'ws://localhost:' + port + '/api/signaling',
  ALLOW_INSECURE_LOCAL_DEV: 'true',
  PASSKEYS_ENABLED: 'true',
  TURN_SHARED_SECRET: 'fixture-only-no-real-provider-20261231',
});
const store = createPostgresStore(config);
const app = buildApp(config, store);
const dist = path.resolve('apps/web-viewer/dist'),
  out = path.resolve('.beacon-dev/passkey-qa');
fs.mkdirSync(out, { recursive: true });
const mime = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
};
function serve(req, reply) {
  const rel = new URL(req.url, origin).pathname;
  if (rel.startsWith('/api/'))
    return reply.code(404).send({ error: 'Unknown fixture API' });
  let f = path.resolve(dist, '.' + rel);
  const relative = path.relative(path.resolve(dist), f);
  if (relative.startsWith('..') || path.isAbsolute(relative))
    return reply.code(404).send();
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory())
    f = path.join(dist, 'index.html');
  return reply
    .type(mime[path.extname(f)] || 'application/octet-stream')
    .send(fs.readFileSync(f));
}
app.get('/', serve);
app.get('/*', serve);
let browser;
const checks = [];
const report = (stage) => {
  checks.push(stage);
  console.log(stage);
  fs.writeFileSync(out + '/ui-result.json', JSON.stringify(checks, null, 2));
};
try {
  await app.listen({ host: '127.0.0.1', port });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.BEACON_QA_EXECUTABLE
      ? { executablePath: process.env.BEACON_QA_EXECUTABLE }
      : { channel: process.env.BEACON_QA_CHANNEL || 'chrome' }),
  });
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
  });
  await ctx.addInitScript(() =>
    localStorage.setItem('beacon.splash.seen.v1', 'true'),
  );
  await ctx.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  const page = await ctx.newPage();
  const replay = (endpoint, payload) =>
    page.evaluate(
      async ({ endpoint, payload }) => {
        const csrf = document.cookie
          .split('; ')
          .find((c) => c.startsWith('beacon_csrf='))
          ?.split('=')[1];
        return (
          await fetch(endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-csrf-token': csrf ?? '',
            },
            body: JSON.stringify(payload),
          })
        ).status;
      },
      { endpoint, payload },
    );
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.goto(origin);
  await page.getByRole('button', { name: 'Sign in with a passkey' }).waitFor();
  await page.screenshot({ path: out + '/passkey-login-desktop.png' });
  await page.setViewportSize({ width: 390, height: 740 });
  await page.screenshot({ path: out + '/passkey-login-mobile.png' });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    true,
  );
  report('login button present and no narrow overflow');
  await page.setViewportSize({ width: 1280, height: 800 });
  const create = await page.evaluate(
    async ({ email, password }) => {
      const r = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return r.status;
    },
    { email, password },
  );
  assert.equal(create, 201);
  await page.goto(origin + '/settings?section=account');
  await page.getByRole('button', { name: 'Add passkey' }).waitFor();
  await page.getByRole('button', { name: 'Add passkey' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Lab key');
  const enrollmentRequest = page.waitForRequest(
    (r) =>
      new URL(r.url()).pathname === '/api/account/passkeys/register/verify' &&
      r.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Create passkey' }).click();
  await page.getByText('Lab key', { exact: true }).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Remove passkey Lab key' }).waitFor();
  const enrollment = (await enrollmentRequest).postDataJSON();
  assert.equal(
    await replay('/api/account/passkeys/register/verify', enrollment),
    401,
  );
  report('registration replay rejected');
  await page.getByText('Lab key', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: out + '/passkey-settings-desktop.png' });
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto(origin + '/settings?section=account');
  await page.getByText('Lab key', { exact: true }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(450);
  await page.screenshot({ path: out + '/passkey-settings-mobile.png' });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  report('explicit virtual enrollment, metadata and mobile layout passed');
  const logout = async () =>
    page.evaluate(async () => {
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith('beacon_csrf='))
        ?.split('=')[1];
      return (
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { 'x-csrf-token': csrf },
        })
      ).status;
    });
  assert.equal(await logout(), 204);
  await page.goto(origin);
  const signInRequest = page.waitForRequest(
    (r) =>
      new URL(r.url()).pathname === '/api/auth/passkeys/verify' &&
      r.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await page
    .getByRole('heading', {
      name: /Add your first device|How will you use this device/,
    })
    .waitFor({ timeout: 20000 });
  assert.equal(
    await replay(
      '/api/auth/passkeys/verify',
      (await signInRequest).postDataJSON(),
    ),
    401,
  );
  report('actual UI username-less passkey sign-in and replay rejection passed');
  await page.goto(origin + '/settings?section=account');
  await page.getByRole('button', { name: 'Remove passkey Lab key' }).waitFor();
  await store.pool.query(
    "update browser_sessions s set reauthenticated_at=now()-interval '20 minutes' from users u where s.user_id=u.id and u.email=$1 and s.revoked_at is null",
    [email],
  );
  await page.getByRole('button', { name: 'Remove passkey Lab key' }).click();
  await page
    .getByRole('button', { name: 'Remove passkey', exact: true })
    .click();
  await page.getByRole('button', { name: 'Confirm with a passkey' }).waitFor();
  await page.waitForTimeout(450);
  await page.screenshot({ path: out + '/passkey-reauth-mobile.png' });
  await page.getByRole('button', { name: 'Confirm with a passkey' }).click();
  await page.getByText('No passkeys added.').waitFor({ timeout: 20000 });
  report('stale session passkey reauthentication then revocation passed');
  assert.equal(await logout(), 204);
  await page.goto(origin);
  await page.getByRole('button', { name: 'Sign in with a passkey' }).waitFor();
  const crossOrigin = await fetch(origin + '/api/auth/passkeys/options', {
    method: 'POST',
    headers: {
      origin: 'https://wrong.example.test',
      'content-type': 'application/json',
    },
    body: '{}',
  });
  assert.equal(crossOrigin.status, 403);
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await page
    .getByText(
      'The passkey request did not complete. Try again or use another sign-in method.',
      { exact: true },
    )
    .waitFor({ timeout: 20000 });
  report('revoked credential and cross-origin request denied');
  const login = await page.evaluate(
    async ({ email, password }) => {
      const r = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return r.status;
    },
    { email, password },
  );
  assert.equal(login, 200);
  report('password fallback passed');
  console.log('UI_VIRTUAL_WEBAUTHN_PASSED');
} finally {
  await browser?.close();
  try {
    await store.pool.query('DELETE FROM users WHERE email=$1', [email]);
  } finally {
    await app.close();
  }
}
