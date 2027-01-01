import {
  act,
  render,
  cleanup,
  screen,
  fireEvent,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { request, ApiError } from './api';
import { loadSharedRecordingForPlayback } from './recording-playback';
import { downloadBlob } from './browser-download';
import { SharedRecordingPage } from './SharedRecordingPage';
vi.mock('./api', () => ({
  request: vi.fn(),
  ApiError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));
vi.mock('./recording-playback', () => ({
  loadSharedRecordingForPlayback: vi.fn(),
  extensionForRecordingMime: () => 'webm',
}));
vi.mock('./browser-download', () => ({ downloadBlob: vi.fn() }));
const lookup = vi.mocked(request);
const load = vi.mocked(loadSharedRecordingForPlayback);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  history.replaceState({}, '', '/');
});
async function open(ms = 1200) {
  vi.useFakeTimers();
  history.replaceState({}, '', '/shared/generated');
  lookup.mockResolvedValueOnce({
    expiresAt: new Date(Date.now() + ms).toISOString(),
  });
  const revokeObjectURL = vi.fn(),
    createObjectURL = vi.fn().mockReturnValue('blob:fixture');
  class FixtureUrl extends URL {
    static override createObjectURL = createObjectURL;
    static override revokeObjectURL = revokeObjectURL;
  }
  vi.stubGlobal('URL', FixtureUrl);
  await act(async () => {
    render(<SharedRecordingPage />);
    await Promise.resolve();
  });
  expect(lookup).toHaveBeenCalledWith(
    '/api/shared-recordings/generated',
    expect.objectContaining({ referrerPolicy: 'no-referrer' }),
  );
  return { createObjectURL, revokeObjectURL };
}
it('expires an open player and releases the local object URL', async () => {
  const { revokeObjectURL } = await open();
  load.mockResolvedValueOnce(new Blob(['synthetic']));
  await act(async () => {
    fireEvent.click(screen.getByText('Play clip'));
    await Promise.resolve();
  });
  expect(screen.getByLabelText('Shared clip')).toBeVisible();
  await act(async () => vi.advanceTimersByTimeAsync(1200));
  expect(screen.getByText(/no longer available/)).toBeVisible();
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:fixture');
});
it.each(['Download', 'Play clip'])(
  'discards late %s when access expires',
  async (action) => {
    const { createObjectURL } = await open();
    let done!: (data: Blob) => void;
    load.mockReturnValueOnce(
      new Promise((resolve) => {
        done = resolve;
      }),
    );
    fireEvent.click(screen.getByText(action));
    const signal = load.mock.calls[0]![1]!;
    await act(async () => vi.advanceTimersByTimeAsync(1200));
    expect(signal.aborted).toBe(true);
    await act(async () => {
      done(new Blob(['synthetic']));
      await Promise.resolve();
    });
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(createObjectURL).not.toHaveBeenCalled();
  },
);
it('removes a revoked grant during viewing without refetching video', async () => {
  const { revokeObjectURL } = await open(3600000);
  load.mockResolvedValueOnce(new Blob(['synthetic']));
  await act(async () => {
    fireEvent.click(screen.getByText('Play clip'));
    await Promise.resolve();
  });
  lookup.mockRejectedValueOnce(new ApiError('unavailable', 404));
  await act(async () => vi.advanceTimersByTimeAsync(180000));
  expect(screen.getByText(/no longer available/)).toBeVisible();
  expect(revokeObjectURL).toHaveBeenCalledOnce();
  expect(load).toHaveBeenCalledOnce();
});
it('clears the entire grant after a wall clock jump during playback loading', async () => {
  const { createObjectURL } = await open(60000);
  let resolve!: (blob: Blob) => void;
  load.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  fireEvent.click(screen.getByText('Play clip'));
  const signal = load.mock.calls[0]![1]!;
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  vi.setSystemTime(Date.now() + 60001);
  await act(async () => {
    resolve(new Blob(['synthetic']));
    await Promise.resolve();
  });
  expect(signal.aborted).toBe(true);
  expect(createObjectURL).not.toHaveBeenCalled();
  expect(screen.getByText(/no longer available/)).toBeVisible();
  expect(vi.getTimerCount()).toBe(0);
});
it('never extends the original deadline when a grant recheck returns a later date', async () => {
  await open(240000);
  const initial = screen.getByText(/This link is available until/).textContent;
  lookup.mockResolvedValueOnce({
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  });
  await act(async () => vi.advanceTimersByTimeAsync(180000));
  expect(screen.getByText(/This link is available until/).textContent).toBe(
    initial,
  );
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(screen.getByText(/no longer available/)).toBeVisible();
});

it('offers an untracked setup link outside clip playback and removes it on expiry', async () => {
  await open();
  const link = screen.getByRole('link', {
    name: 'Turn an old phone into a camera',
  });
  expect(link).toHaveAttribute('href', '/?landing=1');
  expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(link).toHaveAttribute('rel', 'noreferrer');
  expect(link).not.toHaveAttribute('target');
  expect(load).not.toHaveBeenCalled();
  load.mockResolvedValueOnce(new Blob(['synthetic']));
  await act(async () => {
    fireEvent.click(screen.getByText('Play clip'));
    await Promise.resolve();
  });
  expect(screen.getByLabelText('Shared clip')).toBeVisible();
  expect(link).toBeVisible();
  await act(async () => vi.advanceTimersByTimeAsync(1200));
  expect(
    screen.queryByRole('link', { name: 'Turn an old phone into a camera' }),
  ).not.toBeInTheDocument();
});
