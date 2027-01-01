import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { request } from './api';
import { AddDevicePage } from './AddDevicePage';

vi.mock('./api', () => ({ request: vi.fn() }));

const android = {
  arch: 'universal',
  bytes: 1,
  file: 'Beacon-android-0.1.0-alpha10.apk',
  kind: 'apk',
  platform: 'android',
  sha256: 'a',
};

function publish(files: object[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      json: () =>
        Promise.resolve({ files, publishedAt: '2026-10-12', version: '0.4.1' }),
      ok: true,
    }),
  );
}

beforeEach(() => publish([android]));
afterEach(() => {
  cleanup();
  vi.mocked(request).mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function renderPage(onUseBrowser = vi.fn()) {
  return render(<AddDevicePage onBack={vi.fn()} onUseBrowser={onUseBrowser} />);
}
function another() {
  fireEvent.click(screen.getByRole('button', { name: /Another device/ }));
}
describe('AddDevicePage', () => {
  it('asks only where the camera is, with nothing created on entry', () => {
    renderPage();
    expect(screen.getByRole('button', { name: /This device/ })).toBeVisible();
    expect(
      screen.getByRole('button', { name: /Another device/ }),
    ).toBeVisible();
    expect(screen.queryByText('Scan QR code')).toBeNull();
    expect(screen.queryByText('Show pairing code')).toBeNull();
    another();
    expect(
      screen.getByRole('heading', { name: 'Add another device' }),
    ).toHaveFocus();
    expect(screen.getByText('Show pairing code')).toBeVisible();
    expect(screen.getByText('Scan QR code')).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });
  it('opens a scanned claim directly, with no request until explicit confirmation', async () => {
    history.replaceState({}, '', '/camera-mode#beacon-claim-v1=ABCDEF1234');
    try {
      renderPage();
      expect(screen.getByLabelText('Camera code')).toHaveValue('ABCDEF1234');
      expect(screen.queryByText('Show pairing code')).toBeNull();
      expect(request).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Back to methods'));
      expect(await screen.findByText('Show pairing code')).toBeVisible();
    } finally {
      history.replaceState({}, '', '/');
    }
  });
  it('generates one universal QR code only on explicit request and hides competing methods', async () => {
    vi.mocked(request).mockResolvedValue({
      id: 'synthetic-id',
      code: 'ABCD234567',
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderPage();
    another();
    fireEvent.click(screen.getByText('Show pairing code'));
    expect(await screen.findByText('ABCD234567')).toBeVisible();
    expect(screen.getAllByLabelText('Beacon pairing QR code')).toHaveLength(1);
    expect(screen.queryByText('Scan QR code')).toBeNull();
    expect(screen.queryByText('Prepare a computer installer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Share setup link' }));
    await screen.findByText('Link copied');
    expect(writeText).toHaveBeenCalledWith(
      window.location.origin + '/pair?code=ABCD234567',
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('cancels the specific code before restoring the method choices', async () => {
    vi.mocked(request)
      .mockResolvedValueOnce({ id: 'synthetic-id', code: 'TESTCODE12' })
      .mockResolvedValueOnce(undefined);
    renderPage();
    another();
    fireEvent.click(screen.getByText('Show pairing code'));
    fireEvent.click(await screen.findByText('Cancel code'));
    expect(await screen.findByText('Show pairing code')).toBeVisible();
    expect(request).toHaveBeenLastCalledWith(
      '/api/pairing-codes/synthetic-id',
      { method: 'DELETE', keepalive: true },
    );
    expect(screen.queryByText('TESTCODE12')).toBeNull();
  });
  it('leaves the code visible if cancellation fails instead of implying that it was revoked', async () => {
    vi.mocked(request)
      .mockResolvedValueOnce({ id: 'synthetic-id', code: 'TESTCODE12' })
      .mockRejectedValueOnce(new Error('offline'));
    renderPage();
    another();
    fireEvent.click(screen.getByText('Show pairing code'));
    fireEvent.click(await screen.findByText('Cancel code'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not cancel',
    );
    expect(screen.getByText('TESTCODE12')).toBeVisible();
    expect(screen.queryByText('Scan QR code')).toBeNull();
    vi.mocked(request).mockResolvedValueOnce(undefined);
  });
  it('retires a late code when leaving the page before the response', async () => {
    let finish!: (value: { id: string; code: string }) => void;
    vi.mocked(request)
      .mockReturnValueOnce(
        new Promise<{ id: string; code: string }>((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce(undefined);
    const view = renderPage();
    another();
    fireEvent.click(screen.getByText('Show pairing code'));
    view.unmount();
    await act(async () => {
      finish({ id: 'late-id', code: 'SYNTHETIC1' });
      await Promise.resolve();
    });
    expect(request).toHaveBeenLastCalledWith('/api/pairing-codes/late-id', {
      method: 'DELETE',
      keepalive: true,
    });
  });
  it('offers a fresh code once the first expires', async () => {
    vi.useFakeTimers();
    vi.mocked(request)
      .mockResolvedValueOnce({
        id: 'first',
        code: 'FIRSTCODE1',
        expiresAt: new Date(Date.now() + 5000).toISOString(),
      })
      .mockResolvedValueOnce({ id: 'second', code: 'SECONDCODE' })
      .mockResolvedValue(undefined);
    renderPage();
    another();
    fireEvent.click(screen.getByText('Show pairing code'));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByText('FIRSTCODE1')).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    fireEvent.click(screen.getByRole('button', { name: 'Get a new code' }));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByText('SECONDCODE')).toBeVisible();
  });
  it('starts the camera on this device only when requested', () => {
    const onUseBrowser = vi.fn();
    renderPage(onUseBrowser);
    fireEvent.click(screen.getByRole('button', { name: /This device/ }));
    expect(onUseBrowser).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start the camera' }));
    expect(onUseBrowser).toHaveBeenCalledOnce();
  });
  it('keeps the prepared computer installer reachable as an optional route', async () => {
    renderPage();
    another();
    fireEvent.click(screen.getByText('Prepare a computer installer'));
    expect(
      await screen.findByRole('button', { name: 'Create setup' }),
    ).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });
});
