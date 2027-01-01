import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PairLinkPage } from './PublicPages';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState({}, '', '/');
});

it('offers a verified-manifest Android download without an extra discovery click', async () => {
  history.replaceState({}, '', '/pair?code=ABCD234567');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 13');
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: () =>
      Promise.resolve({
        version: 'test',
        files: [
          {
            file: 'Beacon-test.apk',
            platform: 'android',
            kind: 'apk',
            arch: 'universal',
            bytes: 1,
            sha256: 'a',
          },
        ],
      }),
  });
  vi.stubGlobal('fetch', fetch);
  render(<PairLinkPage />);
  expect(
    screen.getByRole('link', { name: 'Continue in browser' }),
  ).toHaveAttribute('href', '/camera-mode/setup?code=ABCD234567');
  const link = await screen.findByRole('link', { name: 'Download Beacon' });
  expect(link).toHaveAttribute('href', '/downloads/Beacon-test.apk');
  expect(link).toHaveAttribute('download');
  expect(fetch).toHaveBeenCalledWith('/downloads/manifest.json', {
    cache: 'no-store',
  });
});

it('provides an honest browser fallback on iOS without pretending an app exists', () => {
  history.replaceState({}, '', '/pair?code=ABCD234567');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<PairLinkPage />);
  expect(
    screen.queryByRole('button', { name: 'Get the Beacon app' }),
  ).toBeNull();
  expect(screen.getByText(/Keep Safari visible/)).toBeVisible();
  expect(fetch).not.toHaveBeenCalled();
});

it('offers browser pairing and can retry a failed published-manifest lookup', async () => {
  history.replaceState({}, '', '/pair?code=ABCD234567');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 13');
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          version: 'test',
          files: [
            {
              file: 'Beacon-test.apk',
              platform: 'android',
              kind: 'apk',
              arch: 'universal',
              bytes: 1,
              sha256: 'a',
            },
          ],
        }),
    });
  vi.stubGlobal('fetch', fetch);
  render(<PairLinkPage />);
  expect(
    screen.getByRole('link', { name: 'Continue in browser' }),
  ).toBeVisible();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Retry app download' }),
  );
  expect(
    await screen.findByRole('link', { name: 'Download Beacon' }),
  ).toHaveAttribute('href', '/downloads/Beacon-test.apk');
  expect(fetch).toHaveBeenCalledTimes(2);
});
