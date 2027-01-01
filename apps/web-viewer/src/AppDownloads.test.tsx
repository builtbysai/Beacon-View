import { fireEvent, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { AppDownloads } from './AppDownloads';

const files = [
  ['windows', 'installer', 'Beacon-Setup-0.4.1-x64.exe', 'x64'],
  ['android', 'apk', 'Beacon-android-0.1.0-alpha10.apk', 'universal'],
].map(([platform, kind, file, arch]) => ({
  arch,
  bytes: 111_000_000,
  file,
  kind,
  platform,
  sha256: (platform === 'android' ? 'b' : 'a').repeat(64),
}));

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      json: () =>
        Promise.resolve({ files, publishedAt: '2026-10-12', version: '0.4.1' }),
      ok: true,
    }),
  );
  vi.stubGlobal('navigator', {
    ...navigator,
    maxTouchPoints: 0,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('defaults to the detected platform and keeps other platforms in one chooser', async () => {
  render(<AppDownloads variant="landing" onOpenWeb={vi.fn()} />);
  const chooser = screen.getByRole('combobox', { name: 'Platform' });
  expect(chooser).toHaveValue('windows');
  const primary = await screen.findByRole('link', {
    name: 'Download for Windows',
  });
  expect(primary).toHaveAttribute(
    'href',
    '/downloads/Beacon-Setup-0.4.1-x64.exe',
  );
  expect(screen.getByText(/Version 0\.4\.1 · 111 MB/)).toBeVisible();
  expect(screen.getByText(/Unsigned installer/)).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'Download for Android' }),
  ).toBeNull();
  fireEvent.change(chooser, { target: { value: 'android' } });
  expect(
    screen.queryByRole('link', { name: 'Download for Windows' }),
  ).toBeNull();
  expect(
    screen.getByRole('link', { name: 'Download for Android' }),
  ).toHaveAttribute('href', '/downloads/Beacon-android-0.1.0-alpha10.apk');
  fireEvent.click(screen.getByRole('button', { name: 'Installation help' }));
  expect(
    screen.getByText(/permission to install from this browser/),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  fireEvent.change(chooser, { target: { value: 'ios' } });
  expect(screen.getByText(/Tap Share, then Add to Home Screen/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Verify checksum' })).toBeNull();
});

it('provides the browser as a landing alternative without duplicating it in the signed-in chooser', async () => {
  render(<AppDownloads variant="app" />);
  await screen.findByRole('link', { name: 'Download for Windows' });
  expect(screen.queryByRole('option', { name: 'Any browser' })).toBeNull();
});

it('verifies only the selected platform and restores focus', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText } });
  render(<AppDownloads variant="app" />);
  await screen.findByRole('link', { name: 'Download for Windows' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Platform' }), {
    target: { value: 'android' },
  });
  const trigger = screen.getByRole('button', { name: 'Verify checksum' });
  trigger.focus();
  fireEvent.click(trigger);
  expect(
    screen.queryByRole('button', { name: /Copy SHA-256 for Beacon-Setup/ }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole('button', { name: /Copy SHA-256 for Beacon-android/ }),
  );
  expect(await screen.findByText('Copied')).toBeVisible();
  expect(writeText).toHaveBeenCalledWith(files[1]?.sha256);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(trigger).toHaveFocus();
});

it('shows a retry rather than a permanent checking state after a failed manifest', async () => {
  vi.mocked(fetch).mockResolvedValueOnce({ ok: false } as Response);
  render(<AppDownloads variant="app" />);
  const retry = await screen.findByRole('button', { name: 'Try again' });
  expect(
    screen.queryByRole('link', { name: 'Download for Windows' }),
  ).toBeNull();
  fireEvent.click(retry);
  expect(
    await screen.findByRole('link', { name: 'Download for Windows' }),
  ).toBeVisible();
});

it('asks an unknown signed-in device to choose rather than guessing', async () => {
  vi.stubGlobal('navigator', {
    ...navigator,
    userAgent: 'unknown',
    maxTouchPoints: 0,
  });
  render(<AppDownloads variant="app" />);
  const chooser = screen.getByRole('combobox', { name: 'Platform' });
  expect(chooser).toHaveValue('');
  expect(
    screen.queryByRole('link', { name: 'Download for Windows' }),
  ).toBeNull();
  fireEvent.change(chooser, { target: { value: 'windows' } });
  expect(
    await screen.findByRole('link', { name: 'Download for Windows' }),
  ).toBeVisible();
});
