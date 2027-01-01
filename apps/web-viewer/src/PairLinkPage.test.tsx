import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PairLinkPage } from './PublicPages';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState({}, '', '/');
});

it('offers a verified-manifest Android download only after the viewer asks', async () => {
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
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Get the Beacon app' }));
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
