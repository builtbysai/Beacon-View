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
  expect(screen.getByRole('radio', { name: 'Windows' })).toBeChecked();
  const primary = await screen.findByRole('link', {
    name: 'Download for Windows',
  });
  expect(primary).toHaveAttribute(
    'href',
    '/downloads/Beacon-Setup-0.4.1-x64.exe',
  );
  expect(screen.getByText(/0\.4\.1 · Windows x64 · 111 MB/)).toBeVisible();
  expect(screen.getByText(/Unsigned installer/)).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'Download for Android' }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Android' }));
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
  fireEvent.click(screen.getByRole('radio', { name: 'iOS' }));
  expect(screen.getByText(/Tap Share, then Add to Home Screen/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Verify checksum' })).toBeNull();
});

it('provides the browser as a landing alternative without duplicating it in the signed-in chooser', async () => {
  render(<AppDownloads variant="app" />);
  await screen.findByRole('link', { name: 'Download for Windows' });
  expect(screen.queryByRole('radio', { name: 'Any browser' })).toBeNull();
});

it('verifies only the selected platform and restores focus', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText } });
  render(<AppDownloads variant="app" />);
  await screen.findByRole('link', { name: 'Download for Windows' });
  fireEvent.click(screen.getByRole('radio', { name: 'Android' }));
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
  expect(screen.getByText('Choose a platform above.')).toBeVisible();
  for (const choice of screen.getAllByRole('radio'))
    expect(choice).not.toBeChecked();
  expect(
    screen.queryByRole('link', { name: 'Download for Windows' }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Windows' }));
  expect(
    await screen.findByRole('link', { name: 'Download for Windows' }),
  ).toBeVisible();
});

it('offers a usable web action and Safari steps on iOS without claiming a native download', () => {
  vi.stubGlobal('navigator', {
    ...navigator,
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    maxTouchPoints: 5,
  });
  const onOpenWeb = vi.fn();
  render(<AppDownloads variant="app" onOpenWeb={onOpenWeb} />);
  expect(screen.getByRole('radio', { name: 'iOS' })).toBeChecked();
  expect(screen.getByText('Coming soon')).toBeVisible();
  expect(
    screen.getByRole('list', { name: 'Install the web app on iPhone or iPad' }),
  ).toBeVisible();
  expect(screen.queryByRole('link', { name: /Download for iOS/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Install web app' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open web app' }));
  expect(onOpenWeb).toHaveBeenCalledOnce();
});

it('keeps choosing iOS on Windows intentional and does not duplicate the landing action', () => {
  const onOpenWeb = vi.fn();
  render(<AppDownloads variant="landing" onOpenWeb={onOpenWeb} />);
  fireEvent.click(screen.getByRole('radio', { name: 'iOS' }));
  expect(onOpenWeb).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Open web app' })).toBeVisible();
  expect(screen.getByText(/Tap Share, then Add to Home Screen/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open web app' }));
  expect(onOpenWeb).toHaveBeenCalledOnce();
});
