import { randomBytes } from 'node:crypto';
import { it, expect } from 'vitest';
import { chromium, firefox } from 'playwright';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { buildApp } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { PostgresStore } from '../src/store.js';
import { resetTestDatabase, testDatabaseUrl } from './test-database.js';

const databaseUrl =
  process.env.BEACON_CLAIM_BROWSER === '1' ? testDatabaseUrl() : undefined;
const store = databaseUrl
  ? new PostgresStore(databaseUrl, {
      encryptionKey: randomBytes(32).toString('base64url'),
      fingerprintKey: randomBytes(32).toString('base64url'),
    })
  : null;
const config: AppConfig | null = databaseUrl
  ? {
      DATABASE_URL: databaseUrl,
      HOST: '127.0.0.1',
      LOG_LEVEL: 'silent',
      NODE_ENV: 'test',
      PORT: 3000,
      SESSION_COOKIE_NAME: 'beacon_session',
      DEVICE_STUN_URL: 'stun:10.0.2.2:3478',
      DEVICE_TURN_URL: 'turn:10.0.2.2:3478',
      ALLOW_INSECURE_LOCAL_DEV: true,
      PUBLIC_BACKEND_ORIGIN: 'http://127.0.0.1:3000',
      SIGNALING_PUBLIC_URL: 'ws://127.0.0.1:3000/api/signaling',
      DEVICE_TURN_TCP_URL: 'turn:10.0.2.2:3478?transport=tcp',
      TURN_CREDENTIAL_TTL_SECONDS: 600,
      TURN_SHARED_SECRET: 'test-shared-secret-with-at-least-32-bytes',
      VIEWER_STUN_URL: 'stun:127.0.0.1:3478',
      VIEWER_TURN_URL: 'turn:127.0.0.1:3478',
      VIEWER_TURN_TCP_URL: 'turn:127.0.0.1:3478?transport=tcp',
      ICE_TRANSPORT_POLICY: 'all',
      WEB_ORIGIN: 'http://127.0.0.1:5173',
    }
  : null;
const app = store && config ? buildApp(config, store) : null;

// Run explicitly with a disposable loopback database and a freshly built viewer.
it.skipIf(process.env.BEACON_CLAIM_BROWSER !== '1')(
  'pairs two independent browsers without capture',
  async () => {
    if (!databaseUrl || new URL(databaseUrl).hostname !== '127.0.0.1')
      throw Error('Loopback fixture required');
    if (!store || !app) throw Error('fixture missing');
    await resetTestDatabase(store.pool);
    await app.listen({ host: '127.0.0.1', port: 3000 });
    const engine =
      process.env.BEACON_TEST_ENGINE === 'firefox' ? firefox : chromium;
    const server = await preview({
      configFile: false,
      root: resolve('..', 'web-viewer'),
      preview: {
        host: '127.0.0.1',
        port: 5173,
        strictPort: true,
        proxy: { '/api': 'http://127.0.0.1:3000' },
      },
    });
    try {
      const browser = await engine.launch({
        ...(process.env.BEACON_TEST_EXECUTABLE
          ? { executablePath: process.env.BEACON_TEST_EXECUTABLE }
          : {}),
      });
      try {
        const origin = 'http://127.0.0.1:5173';
        const camera = await browser.newPage({
          viewport: { width: 390, height: 844 },
        });
        const owner = await browser.newPage({
          viewport: { width: 1280, height: 800 },
        });
        for (const page of [camera, owner]) {
          page.setDefaultTimeout(18000);
          await page.route('**/*', (r) =>
            new URL(r.request().url()).origin === origin
              ? r.continue()
              : r.abort(),
          );
          await page.addInitScript(`Object.defineProperty(navigator.mediaDevices,'getUserMedia',{
            configurable:true,value:()=>{sessionStorage.setItem('attempted-capture','yes'); throw Error('Unexpected capture')}
          })`);
        }
        const registered = await owner.request.post(
          origin + '/api/auth/register',
          {
            data: {
              email: 'synthetic@example.com',
              password: 'a genuinely long password',
            },
            headers: { origin },
          },
        );
        expect(registered.status()).toBe(201);
        for (const width of [320, 390, 1280]) {
          const page = owner;
          await page.setViewportSize({ width, height: 820 });
          await page.route(origin + '/downloads/manifest.json', (r) =>
            r.fulfill({
              json: {
                files: [
                  {
                    file: 'Beacon-android-0.1.0-alpha10.apk',
                    platform: 'android',
                    kind: 'apk',
                    bytes: 5000000,
                    sha256: 'a'.repeat(64),
                    arch: 'universal',
                  },
                ],
                version: '0.4.1',
                publishedAt: '2026-10-12',
              },
            }),
          );
          await page.goto(origin + '/camera-mode');
          await page.getByRole('radio', { name: /Phone or tablet/ }).click();
          const fit = async (label: string) => {
            const result = await page.evaluate<number[]>(
              '[document.documentElement.scrollWidth,window.innerWidth]',
            );
            expect(result[0]!).toBeLessThanOrEqual(result[1]!);
            expect(
              await page
                .locator('.add-device-page svg[aria-label*="QR"]')
                .count(),
            ).toBe(label === 'mobile' ? 0 : 1);
            expect(
              await page.evaluate(
                "Array.from(document.querySelectorAll('.add-device-page button, .add-device-page a, .add-device-page svg')).filter(el=>el.getBoundingClientRect().width>0).every(el=>el.getBoundingClientRect().right <= innerWidth+1 && el.getBoundingClientRect().left>=-1)",
              ),
            ).toBe(true);
          };
          if (width < 700) {
            await page.getByText(/Change device/).click();
            await page.getByRole('radio', { name: /Use this device/ }).click();
            const primary = page.getByRole('button', {
              name: 'Start the camera',
            });
            await primary.waitFor();
            expect(
              (await primary.boundingBox())!.y +
                (await primary.boundingBox())!.height,
            ).toBeLessThanOrEqual(568);
            await page.getByText(/Change device/).click();
            await page.getByRole('radio', { name: /Phone or tablet/ }).click();
          }
          await fit('mobile');
          await page.getByText('Get the Android app', { exact: true }).click();
          await page.getByText('Back to pairing', { exact: true }).waitFor();
          await fit('install');
          await page.getByText('Back to pairing', { exact: true }).click();
          await page.getByText('Show pairing code', { exact: true }).click();
          await page.getByText('Cancel code', { exact: true }).waitFor();
          await fit('code');
          await page.getByText('Cancel code', { exact: true }).click();
          await page.getByText('Show pairing code', { exact: true }).waitFor();
        }
        await owner.goto('about:blank');
        await camera.goto(origin + '/camera-mode/setup');
        await camera.getByText('Show pairing code', { exact: true }).click();
        const code = await camera.locator('.add-device-code-value').innerText();
        await camera.reload();
        await camera.getByText(code, { exact: true }).waitFor();
        await owner.goto(origin + '/camera-mode#beacon-claim-v1=' + code);
        await owner.getByLabel('Camera code', { exact: true }).waitFor();
        expect(new URL(owner.url()).hash).toBe('');
        expect(
          await camera.evaluate(
            'document.documentElement.scrollWidth <= window.innerWidth',
          ),
        ).toBe(true);
        // Feed the rendered QR through the actual scanner, with no hardware.
        const png = (
          await camera.getByLabel('Pair this browser').screenshot()
        ).toString('base64');
        await owner.goto('about:blank');
        await owner.goto(origin + '/camera-mode');
        await owner
          .getByText('Scan or enter a camera code', { exact: true })
          .click();
        await owner.evaluate(
          `(async png=>{
          const canvas=document.createElement('canvas');
          canvas.width=canvas.height=486;
          const image=new Image();
          image.src='data:image/png;base64,'+png;
          await image.decode();
          const context=canvas.getContext('2d');
          context.imageSmoothingEnabled=false;
          context.fillStyle='white';context.fillRect(0,0,486,486);context.drawImage(image,9,9,468,468);
          Object.defineProperty(navigator.mediaDevices,'getUserMedia',{
            value:async()=>{
              const stream=canvas.captureStream(5);
              window.fixtureTrack=stream.getVideoTracks()[0];
              window.fixtureTimer=setInterval(()=>context.drawImage(image,9,9,468,468),120);
              return stream;
            }
          });
        })(${JSON.stringify(png)})`,
        );
        await owner.getByText('Scan QR code', { exact: true }).click();
        await owner.waitForFunction(
          "window.fixtureTrack?.readyState==='ended'",
          undefined,
          { timeout: 6000 },
        );
        await owner.evaluate('clearInterval(window.fixtureTimer)');
        expect(
          (await owner
            .getByLabel('Camera code', { exact: true })
            .inputValue()) === code,
        ).toBe(true);
        expect(
          await camera.getByText('Approve pairing', { exact: true }).count(),
        ).toBe(0);
        await owner
          .getByLabel('Camera name', { exact: true })
          .fill('Synthetic desk');
        await owner.getByText('Request pairing', { exact: true }).click();
        const match = await camera.getByText(/^[A-F0-9]{8}$/).innerText();
        await owner.getByText(match, { exact: true }).waitFor();
        await camera.getByText('Approve pairing', { exact: true }).click();
        await owner.getByText(/Paired. Start Camera Mode/).waitFor();
        expect(
          (await camera.context().cookies()).some(
            (c) => c.name === 'beacon_browser_camera' && c.httpOnly,
          ),
        ).toBe(true);
        expect(
          (await owner.context().cookies()).some(
            (c) => c.name === 'beacon_browser_camera',
          ),
        ).toBe(false);
        for (const page of [camera, owner])
          expect(
            await page.evaluate("sessionStorage.getItem('attempted-capture')"),
          ).toBeNull();
      } finally {
        await browser.close();
      }
    } finally {
      await server.close();
      await app.close();
    }
  },
  75000,
);
