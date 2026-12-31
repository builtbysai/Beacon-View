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

describe('AddDevicePage', () => {
  it('asks which device first and shows nothing else until it is chosen', () => {
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    expect(
      screen.getByRole('radiogroup', {
        name: 'Which device will be the camera?',
      }),
    ).toBeVisible();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.queryByText('Use this device as a camera')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps one tab stop per choice group and makes no code on arrow navigation', async () => {
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    const first = screen.getByRole('radio', { name: /Use this device/ });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    const mobile = screen.getByRole('radio', { name: /Phone or tablet/ });
    expect(mobile).toHaveFocus();
    expect(first.tabIndex).toBe(-1);
    const android = await screen.findByRole('radio', { name: /Android phone/ });
    fireEvent.keyDown(android, { key: 'End' });
    expect(screen.getByRole('radio', { name: /iPhone or iPad/ })).toHaveFocus();
    expect(request).not.toHaveBeenCalled();
  });
  it('opens a scanned request on its own and restores device choices on close', async () => {
    history.replaceState({}, '', '/camera-mode#beacon-claim-v1=ABCDEF1234');
    try {
      render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
      expect(screen.getByLabelText('Camera code')).toHaveValue('ABCDEF1234');
      expect(screen.queryByRole('radiogroup')).toBeNull();
      expect(request).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Scan or enter a camera code'));
      expect(await screen.findByRole('radiogroup')).toBeVisible();
    } finally {
      history.replaceState({}, '', '/');
    }
  });

  it('walks through an Android phone: install the app, then show a single code on explicit request', async () => {
    vi.mocked(request).mockResolvedValue({
      code: 'ABCD234567',
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Phone or tablet/ }));

    expect(request).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Android download QR code')).toBeNull();
    fireEvent.click(screen.getByText('Get the Android app'));
    expect(screen.queryByText('Show pairing code')).toBeNull();
    const download = await screen.findByRole('link', {
      name: /Download for Android/,
    });
    expect(download).toHaveAttribute(
      'href',
      '/downloads/Beacon-android-0.1.0-alpha10.apk',
    );
    expect(screen.getByLabelText('Android download QR code')).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Back to pairing'));
    fireEvent.click(screen.getByText('Show pairing code'));
    expect(await screen.findByText('ABCD234567')).toBeVisible();
    expect(screen.queryByLabelText('Android download QR code')).toBeNull();
    expect(request).toHaveBeenCalledWith(
      '/api/pairing-codes',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(screen.getByText(/Set up this device as a camera/)).toBeVisible();
  });

  it('asks the server to cancel the specific displayed code before clearing it', async () => {
    vi.mocked(request)
      .mockResolvedValueOnce({ id: 'synthetic-id', code: 'TESTCODE12' })
      .mockResolvedValueOnce(undefined);
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Phone or tablet/ }));
    fireEvent.click(screen.getByText('Show pairing code'));
    fireEvent.click(await screen.findByText('Cancel code'));
    expect(await screen.findByText('Show pairing code')).toBeVisible();
    expect(request).toHaveBeenLastCalledWith(
      '/api/pairing-codes/synthetic-id',
      { method: 'DELETE', keepalive: true },
    );
    expect(screen.queryByText('TESTCODE12')).toBeNull();
  });

  it('retires a late code even when the user has already switched to a different device', async () => {
    let finish!: (value: { id: string; code: string }) => void;
    vi.mocked(request)
      .mockReturnValueOnce(
        new Promise<{ id: string; code: string }>((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce(undefined);
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Phone or tablet/ }));
    fireEvent.click(screen.getByText('Show pairing code'));
    fireEvent.click(screen.getByText(/Change device/));
    fireEvent.click(screen.getByRole('radio', { name: /Use this device/ }));
    await act(async () => {
      finish({ id: 'late-id', code: 'SYNTHETIC1' });
      await Promise.resolve();
    });
    expect(request).toHaveBeenLastCalledWith('/api/pairing-codes/late-id', {
      method: 'DELETE',
      keepalive: true,
    });
    expect(screen.queryByText('SYNTHETIC1')).toBeNull();
  });

  it('says so when the Android app is not published on this server', async () => {
    publish([]);
    vi.mocked(request).mockResolvedValue({ code: 'ZZZZ' });
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Phone or tablet/ }));
    fireEvent.click(screen.getByText('Get the Android app'));
    expect(
      await screen.findByText(
        'The Android app isn’t published on this server yet.',
      ),
    ).toBeVisible();
  });

  it('gives an iPhone or iPad the Safari route and an honest note about keeping it awake', async () => {
    vi.mocked(request).mockResolvedValue({ code: 'IOSCODE123' });
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Phone or tablet/ }));
    fireEvent.click(
      await screen.findByRole('radio', { name: /iPhone or iPad/ }),
    );
    fireEvent.click(screen.getByText('Show pairing code'));
    expect(await screen.findByText('IOSCODE123')).toBeVisible();
    expect(screen.getAllByText(/Safari/).length).toBeGreaterThan(0);
    expect(screen.getByText(/keep the device plugged in/)).toBeVisible();
    expect(
      screen.queryByRole('link', { name: /Download for Android/ }),
    ).toBeNull();
  });

  it('offers a new code once the first one has expired', async () => {
    vi.useFakeTimers();
    vi.mocked(request)
      .mockResolvedValueOnce({
        code: 'FIRSTCODE1',
        expiresAt: new Date(Date.now() + 5_000).toISOString(),
      })
      .mockResolvedValueOnce({ code: 'SECONDCODE', expiresAt: undefined });
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /Phone or tablet/ }));
    fireEvent.click(screen.getByText('Show pairing code'));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByText('FIRSTCODE1')).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    fireEvent.click(screen.getByRole('button', { name: 'Get a new code' }));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByText('SECONDCODE')).toBeVisible();
  });

  it('starts the camera in this browser for "This device"', () => {
    const onUseBrowser = vi.fn();
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={onUseBrowser} />);
    fireEvent.click(screen.getByRole('radio', { name: /Use this device/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Start the camera' }));
    expect(onUseBrowser).toHaveBeenCalled();
  });

  it('shows the computer setup inside the page', async () => {
    render(<AddDevicePage onBack={vi.fn()} onUseBrowser={vi.fn()} />);
    fireEvent.click(screen.getByRole('radio', { name: /^Computer/ }));
    expect(
      await screen.findByRole('button', { name: 'Create setup' }),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
});
