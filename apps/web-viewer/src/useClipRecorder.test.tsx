import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useClipRecorder } from './useClipRecorder';

const mocks = vi.hoisted(() => ({
  encrypt: vi.fn(),
  started: vi.fn(),
  request: vi.fn(),
  upload: vi.fn(),
}));

vi.mock('./api', () => ({
  ApiError: class ApiError extends Error {},
  request: mocks.request,
}));

vi.mock('./clip-crypto', () => ({
  encryptClipChunked: mocks.encrypt,
}));

function encryptedFixture() {
  return {
    blob: new Blob(['encrypted']),
    dataKey: 'data-key',
    iv: 'encryption-iv',
    sha256: 'a'.repeat(64),
  };
}

beforeEach(() => {
  mocks.encrypt
    .mockReset()
    .mockImplementation(() => Promise.resolve(encryptedFixture()));
});

vi.mock('./recording-capture', () => ({
  ClipRecorder: class ClipRecorder {
    mimeType = 'video/webm';
    start = mocks.started;
    stop = vi.fn().mockResolvedValue({
      blob: new Blob(['clip']),
      durationMs: 2_000,
    });
    discard = vi.fn();
  },
  DriveUploadError: class DriveUploadError extends Error {
    kind = 'temporary';
  },
  MAX_CLIP_DURATION_MS: 600_000,
  encryptClip: vi.fn().mockResolvedValue({
    blob: new Blob(['encrypted']),
    dataKey: 'data-key',
    iv: 'encryption-iv',
  }),
  pickRecorderMimeType: vi.fn().mockReturnValue('video/webm'),
  recordingContainerType: vi.fn().mockReturnValue('video/webm'),
  sha256Hex: vi.fn().mockResolvedValue('a'.repeat(64)),
  uploadClipToDrive: mocks.upload,
}));

afterEach(() => {
  vi.clearAllMocks();
});

it('retries the encrypted clip and then retries only completion once Drive returns an ID', async () => {
  mocks.request
    .mockResolvedValueOnce({ recording: { id: 'recording-1' } })
    .mockResolvedValueOnce({ uploadUrl: 'https://drive.example/upload' })
    .mockRejectedValueOnce(new Error('Completion interrupted'))
    .mockResolvedValueOnce(undefined);
  mocks.upload
    .mockRejectedValueOnce(new Error('Drive temporarily unavailable'))
    .mockResolvedValueOnce('provider-file-1');
  const { result } = renderHook(() => useClipRecorder('camera-1'));

  act(() => result.current.start({} as MediaStream));
  await waitFor(() => expect(result.current.state.status).toBe('recording'));
  act(() => result.current.stop());
  await waitFor(() => expect(result.current.state.status).toBe('failed'));

  act(() => result.current.retry());
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/api/recordings/recording-1/complete',
      expect.objectContaining({
        body: JSON.stringify({ providerFileId: 'provider-file-1' }),
      }),
    ),
  );
  await waitFor(() => expect(result.current.state.status).toBe('failed'));
  expect(result.current.hasPendingUpload).toBe(true);
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.state.status).toBe('available'));

  expect(mocks.upload).toHaveBeenCalledTimes(2);
  expect(mocks.request).toHaveBeenLastCalledWith(
    '/api/recordings/recording-1/complete',
    expect.objectContaining({ method: 'POST' }),
  );
  expect(
    mocks.request.mock.calls.filter(
      ([path]) => path === '/api/recordings/recording-1/upload-session',
    ),
  ).toHaveLength(1);
});

it('cancels a held retry on access loss even if Drive responds late', async () => {
  mocks.request
    .mockResolvedValueOnce({ recording: { id: 'held' } })
    .mockResolvedValueOnce({ uploadUrl: 'https://drive.example/session' });
  let finishPut!: (id: string) => void;
  const put = new Promise<string>((resolve) => {
    finishPut = resolve;
  });
  mocks.upload
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(put);
  const { result, rerender } = renderHook(
    (allowed) => useClipRecorder('camera-1', allowed),
    { initialProps: true },
  );
  act(() => result.current.start({} as MediaStream));
  await waitFor(() => expect(result.current.state.status).toBe('recording'));
  act(() => result.current.stop());
  await waitFor(() => expect(result.current.hasPendingUpload).toBe(true));
  act(() => {
    result.current.retry();
    result.current.retry();
  });
  expect(mocks.upload).toHaveBeenCalledTimes(2);
  expect(mocks.upload.mock.calls[1]?.[1]).toBe(mocks.upload.mock.calls[0]?.[1]);
  rerender(false);
  expect(result.current.hasPendingUpload).toBe(false);
  expect((mocks.upload.mock.calls[1]?.[2] as AbortSignal).aborted).toBe(true);
  await act(async () => {
    finishPut('late-file');
    await put;
  });
  act(() => result.current.retry());
  expect(result.current.state.status).toBe('failed');
  expect(mocks.request).toHaveBeenLastCalledWith(
    '/api/recordings/held/fail',
    expect.anything(),
  );
  expect(mocks.upload).toHaveBeenCalledTimes(2);
});

it('does not create a Drive upload session when access is lost during encryption', async () => {
  mocks.request.mockResolvedValueOnce({ recording: { id: 'encrypting' } });
  let release!: (value: ReturnType<typeof encryptedFixture>) => void;
  const encrypted = new Promise<ReturnType<typeof encryptedFixture>>(
    (resolve) => {
      release = resolve;
    },
  );
  mocks.encrypt.mockReturnValueOnce(encrypted);
  const { result, rerender } = renderHook(
    (allowed) => useClipRecorder('camera-1', allowed),
    { initialProps: true },
  );
  act(() => result.current.start({} as MediaStream));
  await waitFor(() => expect(result.current.state.status).toBe('recording'));
  act(() => result.current.stop());
  await waitFor(() => expect(mocks.encrypt).toHaveBeenCalledTimes(1));
  rerender(false);
  await act(async () => {
    release(encryptedFixture());
    await encrypted;
  });
  expect(result.current.state.status).toBe('failed');
  expect(result.current.hasPendingUpload).toBe(false);
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.request.mock.calls.map(([url]) => String(url))).toEqual([
    '/api/recordings',
    '/api/recordings/encrypting/fail',
  ]);
});

/** A minimal fake MediaStreamTrack/MediaStream good enough to exercise the
 * 'ended' watcher without a real getUserMedia/RTCPeerConnection stream. */
function fakeStreamWithTrack() {
  const listeners = new Map<string, () => void>();
  const track = {
    addEventListener: vi.fn((type: string, handler: () => void) => {
      listeners.set(type, handler);
    }),
    removeEventListener: vi.fn((type: string) => {
      listeners.delete(type);
    }),
  };
  return {
    stream: { getVideoTracks: () => [track] } as unknown as MediaStream,
    track,
    fireEnded: () => listeners.get('ended')?.(),
  };
}

it('aborts (without uploading) when the source stream ends unexpectedly', async () => {
  mocks.request.mockResolvedValueOnce({ recording: { id: 'recording-2' } });
  mocks.request.mockResolvedValueOnce(undefined); // best-effort /fail report
  const { result } = renderHook(() => useClipRecorder('camera-1'));
  const { stream, fireEnded } = fakeStreamWithTrack();

  act(() => result.current.start(stream));
  await waitFor(() => expect(result.current.state.status).toBe('recording'));

  act(() => fireEnded());

  expect(result.current.state.status).toBe('failed');
  expect(result.current.state.error).toMatch(/stream ended/i);
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.request).toHaveBeenCalledWith(
    '/api/recordings/recording-2/fail',
    expect.objectContaining({
      body: JSON.stringify({ reason: 'capture_failed' }),
    }),
  );
  // A second 'ended' after the stream is already discarded is a no-op --
  // nothing left to abort twice.
  mocks.request.mockClear();
  act(() => fireEnded());
  expect(mocks.request).not.toHaveBeenCalled();
});

it.each(['unmount', 'abort', 'replaced', 'ended'])(
  'does not capture or upload after a delayed start is invalidated: %s',
  async (reason) => {
    let release!: () => void;
    mocks.request
      .mockReturnValueOnce(
        new Promise((resolve) => {
          release = () => resolve({ recording: { id: 'late' } });
        }),
      )
      .mockResolvedValue(undefined);
    const { result, unmount, rerender } = renderHook(
      (id: string) => useClipRecorder(id),
      { initialProps: 'first' },
    );
    const stream = {
      getVideoTracks: () => [
        { readyState: reason === 'ended' ? 'ended' : 'live' },
      ],
    } as unknown as MediaStream;
    act(() => {
      result.current.start(stream);
      result.current.start(stream);
    });
    expect(mocks.request).toHaveBeenCalledTimes(1);
    if (reason === 'abort') act(() => result.current.abort('Privacy mode'));
    if (reason === 'unmount') unmount();
    if (reason === 'replaced') rerender('second');
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(mocks.started).not.toHaveBeenCalled();
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.request).toHaveBeenLastCalledWith(
      '/api/recordings/late/fail',
      expect.objectContaining({ method: 'POST' }),
    );
  },
);
it('rejects delayed stream acquisition after permission loss', () => {
  const { result, rerender } = renderHook(
    (allowed) => useClipRecorder('first', allowed),
    { initialProps: true },
  );
  const start = result.current.start;
  rerender(false);
  act(() => start({} as MediaStream));
  expect(mocks.request).not.toHaveBeenCalled();
});

it.each(['replacement', 'unmount'])(
  'cancels a pending session on %s',
  async (reason) => {
    let release!: () => void;
    mocks.request
      .mockResolvedValueOnce({ recording: { id: 'old' } })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          release = () => resolve({ uploadUrl: 'https://drive.example/old' });
        }),
      );
    const { result, rerender, unmount } = renderHook(
      (id: string) => useClipRecorder(id),
      { initialProps: 'first' },
    );
    act(() => result.current.start({} as MediaStream));
    await waitFor(() => expect(result.current.state.status).toBe('recording'));
    act(() => result.current.stop());
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    if (reason === 'replacement') rerender('second');
    else unmount();
    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    if (reason === 'replacement')
      expect(result.current.hasPendingUpload).toBe(false);
  },
);
