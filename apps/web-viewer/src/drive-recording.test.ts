import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DRIVE_CONNECT_MESSAGE,
  DRIVE_CONNECT_URL,
  driveRecordingState,
  finishDriveConnectPopup,
  useDriveRecording,
} from './drive-recording';

const disconnected = {
  configured: true,
  connected: false,
  recordingsConnected: false,
  providerEmail: null,
  updatedAt: null,
};
const ready = { ...disconnected, connected: true, recordingsConnected: true };

function statusResponse(body: object) {
  return {
    json: () => Promise.resolve(body),
    ok: true,
    status: 200,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Drive readiness for recordings', () => {
  it('reads the status the server reports', () => {
    expect(driveRecordingState(ready)).toBe('ready');
    expect(
      driveRecordingState({
        ...disconnected,
        expired: true,
        recordingsConnected: false,
      }),
    ).toBe('expired');
    expect(driveRecordingState(disconnected)).toBe('not_connected');
    expect(driveRecordingState({ ...disconnected, configured: false })).toBe(
      'unavailable',
    );
  });

  it('requires a coherent authenticated status before offering recording', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(statusResponse(ready))
      .mockResolvedValueOnce(
        statusResponse({ ...ready, recordingsConnected: 'false' }),
      )
      .mockResolvedValueOnce(statusResponse({ ...ready, connected: false }))
      .mockResolvedValueOnce(statusResponse({ ...ready, expired: true }))
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useDriveRecording(true));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    for (const reason of [
      'string flag',
      'disconnected',
      'expired',
      'offline',
    ]) {
      act(() => result.current.refresh());
      await waitFor(() => expect(result.current.state, reason).toBe('unknown'));
    }
  });

  it('ignores an older ready response after a newer check fails', async () => {
    let resolve!: (response: ReturnType<typeof statusResponse>) => void;
    const delayed = new Promise<ReturnType<typeof statusResponse>>((done) => {
      resolve = done;
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(statusResponse(ready))
        .mockReturnValueOnce(delayed)
        .mockRejectedValue(new Error('offline')),
    );
    const { result } = renderHook(() => useDriveRecording(true));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    act(() => result.current.refresh());
    expect(result.current.state).toBe('checking');
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.state).toBe('unknown'));
    await act(async () => {
      resolve(statusResponse(ready));
      await delayed;
    });
    expect(result.current.state).toBe('unknown');
  });

  it('connects in a small window and notices when Drive is ready', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        statusResponse({
          ...disconnected,
          expired: true,
          recordingsConnected: false,
        }),
      )
      .mockResolvedValue(statusResponse(ready));
    vi.stubGlobal('fetch', fetch);
    const open = vi.spyOn(window, 'open').mockReturnValue(window);
    const { result } = renderHook(() => useDriveRecording(true));
    await waitFor(() => expect(result.current.state).toBe('expired'));

    act(() => result.current.connect());
    expect(open).toHaveBeenCalledWith(
      DRIVE_CONNECT_URL,
      'beacon-drive-connect',
      expect.stringContaining('popup'),
    );
    expect(result.current.connecting).toBe(true);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: location.origin,
          source: null,
          data: { type: DRIVE_CONNECT_MESSAGE, result: 'denied' },
        }),
      );
    });
    expect(result.current.connecting).toBe(true);
    // The popup reports success; the page re-checks at once.
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { result: 'connected', type: DRIVE_CONNECT_MESSAGE },
          origin: window.location.origin,
          source: window,
        }),
      );
    });
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current.connecting).toBe(false);
  });

  it('explains a blocked pop-up instead of doing nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(statusResponse(disconnected)),
    );
    vi.spyOn(window, 'open').mockReturnValue(null);
    const { result } = renderHook(() => useDriveRecording(true));
    await waitFor(() => expect(result.current.state).toBe('not_connected'));
    act(() => result.current.connect());
    expect(result.current.connecting).toBe(false);
    expect(result.current.connectError).toMatch(/blocked/i);
  });

  it('reports a declined consent', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(statusResponse(disconnected)),
    );
    vi.spyOn(window, 'open').mockReturnValue(window);
    const { result } = renderHook(() => useDriveRecording(true));
    await waitFor(() => expect(result.current.state).toBe('not_connected'));
    act(() => result.current.connect());
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { result: 'denied', type: DRIVE_CONNECT_MESSAGE },
          origin: window.location.origin,
          source: window,
        }),
      );
    });
    expect(result.current.connecting).toBe(false);
    expect(result.current.connectError).toMatch(/wasn’t granted/i);
  });

  it('ignores messages from other sites', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(statusResponse(disconnected)),
    );
    vi.spyOn(window, 'open').mockReturnValue(window);
    const { result } = renderHook(() => useDriveRecording(true));
    await waitFor(() => expect(result.current.state).toBe('not_connected'));
    act(() => result.current.connect());
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { result: 'denied', type: DRIVE_CONNECT_MESSAGE },
          origin: 'https://evil.example',
        }),
      );
    });
    expect(result.current.connecting).toBe(true);
    expect(result.current.connectError).toBe('');
  });

  it('closes the consent popup after telling the page that opened it', () => {
    const postMessage = vi.fn();
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: { postMessage },
    });
    window.history.replaceState(
      {},
      '',
      '/settings?section=storage&drive=connected',
    );
    expect(finishDriveConnectPopup()).toBe(true);
    expect(postMessage).toHaveBeenCalledWith(
      { result: 'connected', type: DRIVE_CONNECT_MESSAGE },
      window.location.origin,
    );
    expect(close).toHaveBeenCalled();
    window.history.replaceState({}, '', '/');
    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: null,
    });
  });
});

it('keeps a failed check unknown and rejects a late ready result after revocation', async () => {
  let resolve!: (result: ReturnType<typeof statusResponse>) => void;
  const delayed = new Promise<ReturnType<typeof statusResponse>>((done) => {
    resolve = done;
  });
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(delayed);
  vi.stubGlobal('fetch', fetch);
  const { result } = renderHook(() => useDriveRecording(true));
  await waitFor(() => expect(result.current.state).toBe('unknown'));
  act(() => result.current.refresh());
  act(() => result.current.report('drive_reconnect_required'));
  await act(async () => {
    resolve(statusResponse(ready));
    await delayed;
  });
  expect(result.current.state).toBe('expired');
});

it('clears readiness across disable and re-enable', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(statusResponse(ready))
    .mockImplementation(() => new Promise(() => {}));
  vi.stubGlobal('fetch', fetch);
  const { result, rerender } = renderHook(
    (enabled: boolean) => useDriveRecording(enabled),
    { initialProps: true },
  );
  await waitFor(() => expect(result.current.state).toBe('ready'));
  rerender(false);
  act(() => result.current.connect());
  rerender(true);
  expect(result.current.state).toBe('checking');
  expect(result.current.connecting).toBe(false);
});

it('ends popup waiting when the callback cannot confirm recording access', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(statusResponse(disconnected))
      .mockRejectedValue(new Error('offline')),
  );
  vi.spyOn(window, 'open').mockReturnValue(window);
  const { result } = renderHook(() => useDriveRecording(true));
  await waitFor(() => expect(result.current.state).toBe('not_connected'));
  act(() => result.current.connect());
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: location.origin,
        data: { type: DRIVE_CONNECT_MESSAGE, result: 'connected' },
      }),
    );
  });
  expect(result.current.connecting).toBe(false);
  await waitFor(() => expect(result.current.state).toBe('unknown'));
});

it('blocks a second consent request until the returned consent is verified', async () => {
  let resolve!: (response: ReturnType<typeof statusResponse>) => void;
  const delayed = new Promise<ReturnType<typeof statusResponse>>((done) => {
    resolve = done;
  });
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(statusResponse(disconnected))
      .mockReturnValueOnce(delayed),
  );
  const open = vi.spyOn(window, 'open').mockReturnValue(window);
  const { result } = renderHook(() => useDriveRecording(true));
  await waitFor(() => expect(result.current.state).toBe('not_connected'));
  act(() => result.current.connect());
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: location.origin,
        data: { type: DRIVE_CONNECT_MESSAGE, result: 'connected' },
      }),
    );
  });
  expect(result.current.state).toBe('checking');
  act(() => result.current.connect());
  expect(open).toHaveBeenCalledOnce();
  await act(async () => {
    resolve(statusResponse(disconnected));
    await delayed;
  });
  expect(result.current.state).toBe('not_connected');
  expect(result.current.connectError).toMatch(/not confirmed/i);
});
