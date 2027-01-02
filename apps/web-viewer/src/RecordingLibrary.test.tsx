import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { RecordingLibrary } from './RecordingLibrary';

const playback = vi.hoisted(() => ({ load: vi.fn(), download: vi.fn() }));
vi.mock('./recording-playback', () => ({
  loadRecordingForPlayback: playback.load,
  extensionForRecordingMime: () => 'webm',
}));
vi.mock('./browser-download', () => ({ downloadBlob: playback.download }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
  playback.load.mockReset();
  playback.download.mockReset();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('keeps the authorized library usable when bookmark storage is corrupt or blocked', async () => {
  localStorage.setItem('blocked-bookmarks', '{invalid');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          recordings: [
            {
              id: 'clip',
              cameraName: 'Door',
              deviceName: 'Phone',
              status: 'available',
              createdAt: '2026-09-24T12:00:00Z',
            },
          ],
        }),
        { status: 200 },
      ),
    ),
  );
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  render(<RecordingLibrary bookmarkStorageKey="blocked-bookmarks" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Star clip' }));
  expect(
    await screen.findByText(/this browser could not save them/),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Starred' }));
  expect(screen.getByRole('button', { name: 'Play clip' })).toBeVisible();
});

it('keeps bookmarks scoped and only shows authorized clips across reload and pagination', async () => {
  let allowed = true;
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((path: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            recordings: allowed
              ? [
                  {
                    id: path.includes('cursor=') ? 'older' : 'recent',
                    cameraId: 'camera',
                    cameraName: 'Door',
                    deviceName: 'Phone',
                    status: 'available',
                    createdAt: '2026-09-24T12:00:00Z',
                  },
                ]
              : [],
            nextCursor: !path.includes('cursor=') && allowed ? 'next' : null,
          }),
          { status: 200 },
        ),
      ),
    ),
  );
  const view = render(
    <RecordingLibrary key="a" bookmarkStorageKey="bookmarks-a" />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Star clip' }));
  fireEvent.click(screen.getByRole('button', { name: 'Starred' }));
  expect(screen.getByRole('button', { name: 'Play clip' })).toBeVisible();
  view.rerender(<RecordingLibrary key="b" bookmarkStorageKey="bookmarks-b" />);
  expect(
    await screen.findByRole('button', { name: 'Star clip' }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Starred' }));
  expect(
    screen.queryByRole('button', { name: 'Play clip' }),
  ).not.toBeInTheDocument();
  expect(screen.getByText('No matches in loaded clips')).toBeVisible();
  expect(screen.getByText(/Load more to check older clips/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Load more' }),
    ).not.toBeInTheDocument(),
  );
  expect(await screen.findByText('No starred clips')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByLabelText('Search clips')).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Starred' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  view.rerender(
    <RecordingLibrary key="a-reload" bookmarkStorageKey="bookmarks-a" />,
  );
  expect(
    await screen.findByRole('button', { name: 'Unstar clip' }),
  ).toBeVisible();
  allowed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  expect(await screen.findByText('No recorded clips yet.')).toBeVisible();
  expect(playback.load).not.toHaveBeenCalled();
  expect(localStorage.getItem('bookmarks-a')).toBe('["recent"]');
});

it('opens and releases a decrypted recording from Activity', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          recordings: [
            {
              id: 'clip-1',
              cameraName: 'Front door',
              deviceName: 'Spare phone',
              status: 'available',
              createdAt: '2026-09-24T12:00:00Z',
            },
          ],
        }),
        { status: 200 },
      ),
    ),
  );
  const createUrl = vi.fn().mockReturnValue('blob:beacon-clip');
  const revokeUrl = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createUrl,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: revokeUrl,
  });
  playback.load.mockResolvedValue(new Blob(['private clip']));

  render(<RecordingLibrary />);
  fireEvent.click(await screen.findByRole('button', { name: 'Play clip' }));
  expect(await screen.findByLabelText('Recorded clip')).toHaveAttribute(
    'src',
    'blob:beacon-clip',
  );
  const reader = within(screen.getByRole('dialog', { name: 'Front door' }));
  expect(reader.getByText(/Spare phone/)).toBeVisible();
  expect(reader.queryByRole('button', { name: 'Share clip' })).toBeNull();
  fireEvent.error(screen.getByLabelText('Recorded clip'));
  expect(reader.getByRole('alert')).toHaveTextContent('could not play');
  expect(revokeUrl).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Close clip' }));
  expect(revokeUrl).toHaveBeenCalledWith('blob:beacon-clip');
});

it('labels and removes a failed recording', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          recordings: [
            {
              id: 'clip-failed',
              cameraName: 'Back door',
              deviceName: 'Pixel',
              status: 'failed',
              createdAt: '2026-09-25T12:00:00Z',
            },
          ],
        }),
        { status: 200 },
      ),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);

  render(<RecordingLibrary canDelete />);
  expect(await screen.findByText('Recording failed')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }),
  );
  expect(await screen.findByText('No recorded clips yet.')).toBeInTheDocument();
  expect(fetchMock).toHaveBeenLastCalledWith(
    '/api/recordings/clip-failed',
    expect.objectContaining({ method: 'DELETE' }),
  );
});

it('hides delete controls for a viewer without delete access, but still allows playback', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          recordings: [
            {
              id: 'clip-2',
              cameraName: 'Front door',
              deviceName: 'Spare phone',
              status: 'available',
              createdAt: '2026-09-24T12:00:00Z',
            },
            {
              id: 'clip-failed-2',
              cameraName: 'Back door',
              deviceName: 'Pixel',
              status: 'failed',
              createdAt: '2026-09-25T12:00:00Z',
            },
          ],
        }),
        { status: 200 },
      ),
    ),
  );

  render(<RecordingLibrary />);
  await screen.findByRole('button', { name: 'Play clip' });
  expect(
    screen.queryByRole('button', { name: 'Delete clip' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Remove' }),
  ).not.toBeInTheDocument();
  const options = screen.getByRole('button', {
    name: 'Clip options for Front door',
  });
  fireEvent.click(options);
  expect(
    await screen.findByRole('menuitem', { name: 'Download clip' }),
  ).toBeInTheDocument();
  expect(screen.queryByRole('menuitem', { name: 'Delete clip' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: 'Share clip' })).toBeNull();
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(options).toHaveFocus();
});

it('keeps stars changed during pagination even when another clip is absent', async () => {
  localStorage.setItem('stars', '["gone"]');
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const page = (id: string, nextCursor: string | null) =>
    Response.json({
      recordings: [
        { id, cameraName: id, deviceName: 'Phone', status: 'available' },
      ],
      nextCursor,
    });
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(page('recent', 'older'))
      .mockReturnValueOnce(pending),
  );
  render(<RecordingLibrary bookmarkStorageKey="stars" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  fireEvent.click(screen.getByRole('button', { name: 'Star clip' }));
  finish(page('older', null));
  await screen.findByText('older');
  expect(localStorage.getItem('stars')).toBe('["gone","recent"]');
});

it('opens only the requested Activity clip after a bounded search and continuation', async () => {
  let index = 0;
  const fetchPage = vi.fn(() => {
    const id = String(++index);
    return Promise.resolve(
      Response.json({
        recordings: [
          { id, cameraName: id, deviceName: 'Phone', status: 'available' },
        ],
        nextCursor: id,
      }),
    );
  });
  vi.stubGlobal('fetch', fetchPage);
  playback.load.mockRejectedValue(new Error('offline'));
  render(<RecordingLibrary focusRecordingId="5" />);
  const more = await screen.findByRole('button', {
    name: 'Continue searching',
  });
  expect(playback.load).not.toHaveBeenCalled();
  fireEvent.click(more);
  await waitFor(() =>
    expect(playback.load).toHaveBeenCalledWith('5', expect.anything()),
  );
  expect(playback.load).toHaveBeenCalledTimes(1);
});

it('stops at a repeated cursor without playing another clip', async () => {
  const list = vi.fn(() =>
    Promise.resolve(Response.json({ recordings: [], nextCursor: 'same' })),
  );
  vi.stubGlobal('fetch', list);
  render(<RecordingLibrary focusRecordingId="missing" />);
  await screen.findByText(/load older clips/i);
  expect(list).toHaveBeenCalledTimes(2);
  expect(playback.load).not.toHaveBeenCalled();
});

it('keeps retry focus and cancels pending playback before making a local URL', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          recordings: [
            {
              id: 'synthetic',
              cameraName: 'Fixture',
              deviceName: 'Test',
              status: 'available',
              durationMs: 61000,
              createdAt: '2026-01-01T11:00:00Z',
            },
          ],
        }),
      ),
    ),
  );
  let resolve!: (b: Blob) => void;
  playback.load.mockRejectedValueOnce(new Error('Unavailable'));
  playback.load.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const create = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: create,
  });
  render(<RecordingLibrary canShare />);
  fireEvent.click(await screen.findByRole('button', { name: 'Play clip' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Fixture' }));
  expect(dialog.getByText(/1:01/)).toBeVisible();
  expect(dialog.getByRole('button', { name: 'Share clip' })).toBeDisabled();
  const retry = await dialog.findByRole('button', { name: 'Retry playback' });
  retry.focus();
  fireEvent.click(retry);
  const close = dialog.getByRole('button', { name: 'Close clip' });
  expect(close).toHaveFocus();
  const signal = playback.load.mock.calls[1]![1] as AbortSignal;
  fireEvent.click(close);
  expect(signal.aborted).toBe(true);
  await act(async () => {
    resolve(new Blob(['synthetic']));
    await Promise.resolve();
  });
  expect(create).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('distinguishes initial error from empty and hides filters until clips exist', async () => {
  const onOpenCameras = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ recordings: [], nextCursor: null }), {
          status: 200,
        }),
      ),
  );
  render(<RecordingLibrary onOpenCameras={onOpenCameras} />);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText('No recorded clips yet.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(await screen.findByText('No recorded clips yet.')).toBeVisible();
  expect(screen.queryByRole('searchbox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Starred' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'View cameras' }));
  expect(onOpenCameras).toHaveBeenCalledOnce();
});

it('keeps undated clips last and limits recent clips to known elapsed times', async () => {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const recordings = [
    ['Bad', '../private'],
    ['Older', new Date(now - 2 * 86400000).toISOString()],
    ['Missing', undefined],
    ['Recent', new Date(now - 1000).toISOString()],
    ['Impossible', '2026-02-30T00:00:00Z'],
    ['Ahead', new Date(now + 86400000).toISOString()],
  ].map(([cameraName, createdAt]) => ({
    id: cameraName,
    cameraName,
    deviceName: 'Fixture',
    status: 'available',
    createdAt,
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ recordings })),
  );
  render(<RecordingLibrary bookmarkStorageKey="fixture" />);
  await screen.findByText('Recent');
  const names = () =>
    screen
      .getAllByRole('listitem')
      .map((row) => row.querySelector('strong')?.textContent);
  expect(names()).toEqual([
    'Ahead',
    'Recent',
    'Older',
    'Bad',
    'Missing',
    'Impossible',
  ]);
  expect(
    screen.getByText('Bad').closest('li')?.querySelector('time'),
  ).toBeNull();
  const filter = screen.getByLabelText('Filter clips by time');
  fireEvent.change(filter, { target: { value: '24' } });
  expect(names()).toEqual(['Recent']);
  fireEvent.change(filter, { target: { value: '7' } });
  expect(names()).toEqual(['Recent', 'Older']);
});

it('keeps a clip with invalid metadata playable and suggests a sanitized download name', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({
        recordings: [
          {
            id: 'fixture',
            cameraName: '../Front\\porch',
            deviceName: 'Fixture device',
            status: 'available',
            createdAt: '../private',
          },
        ],
      }),
    ),
  );
  playback.load.mockRejectedValueOnce(new Error('synthetic unavailable'));
  render(<RecordingLibrary />);
  fireEvent.click(await screen.findByRole('button', { name: 'Play clip' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/Unknown date/)).toBeVisible();
  await dialog.findByText(/synthetic unavailable|couldn.t be played/i);
  fireEvent.click(dialog.getByRole('button', { name: 'Close clip' }));
  const fake = new Blob([], { type: 'video/webm' });
  playback.load.mockResolvedValueOnce(fake);
  fireEvent.click(screen.getByRole('button', { name: /Clip options/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: /Download/ }));
  await waitFor(() =>
    expect(playback.download).toHaveBeenCalledWith(
      fake,
      'beacon--front-porch-unknown-date.webm',
    ),
  );
});

it('lets the user stop an older-clip search after the bounded batch', async () => {
  let index = 0;
  const fetchPage = vi.fn(() => {
    const id = String(++index);
    return Promise.resolve(
      Response.json({
        recordings: [
          { id, cameraName: id, deviceName: 'Phone', status: 'available' },
        ],
        nextCursor: id,
      }),
    );
  });
  vi.stubGlobal('fetch', fetchPage);
  render(<RecordingLibrary focusRecordingId="missing" />);
  await screen.findByRole('button', { name: 'Continue searching' });
  expect(fetchPage).toHaveBeenCalledTimes(4);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(
    screen.queryByRole('button', { name: 'Continue searching' }),
  ).toBeNull();
  expect(screen.getByRole('button', { name: 'Load more' })).toBeVisible();
  expect(fetchPage).toHaveBeenCalledTimes(4);
  expect(playback.load).not.toHaveBeenCalled();
});

it('does not overwrite another star changed while a removal is pending', async () => {
  localStorage.setItem('stars', '["failed"]');
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          recordings: [
            {
              id: 'failed',
              cameraName: 'Failed clip',
              deviceName: 'Phone',
              status: 'failed',
            },
            {
              id: 'keep',
              cameraName: 'Keep clip',
              deviceName: 'Phone',
              status: 'available',
            },
          ],
          nextCursor: null,
        }),
      )
      .mockReturnValueOnce(pending),
  );
  render(<RecordingLibrary canDelete bookmarkStorageKey="stars" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
  fireEvent(dialog, new Event('cancel'));
  fireEvent.click(screen.getByRole('button', { name: 'Star clip' }));
  finish(new Response(null, { status: 204 }));
  await waitFor(() => expect(screen.queryByText('Failed clip')).toBeNull());
  expect(localStorage.getItem('stars')).toBe('["keep"]');
});

it('requires an explicit acknowledgement even when a refresh loses the clip', async () => {
  const clip = {
    id: 'door',
    cameraName: 'Front door',
    deviceName: 'Phone',
    status: 'available',
  };
  const inventory = () => Response.json({ recordings: [clip] });
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(inventory())
    .mockResolvedValueOnce(Response.json({}, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ recordings: [] }));
  vi.stubGlobal('fetch', fetchMock);
  localStorage.setItem('stars', '["door"]');
  render(<RecordingLibrary canDelete bookmarkStorageKey="stars" />);
  fireEvent.click(await screen.findByRole('button', { name: /Clip options/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: /Delete clip/ }));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent(/may remain/);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete clip' }));
  await screen.findByText(/confirm removal/);
  expect(screen.getByText('Front door')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('No recorded clips yet.');
  expect(screen.getByText(/confirm removal/)).toBeVisible();
  expect(localStorage.getItem('stars')).toBe('["door"]');
});

it('ignores a late refresh and blocks playback while removing a clip', async () => {
  const clip = {
    id: 'one',
    cameraName: 'Porch',
    deviceName: 'Test',
    status: 'available',
  };
  const page = () => Response.json({ recordings: [clip] });
  let list!: (r: Response) => void;
  let finish!: (r: Response) => void;
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(page())
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        list = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce(page());
  vi.stubGlobal('fetch', fetchMock);
  render(<RecordingLibrary canDelete />);
  await screen.findByText('Porch');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  fireEvent.click(screen.getByRole('button', { name: /Clip options/ }));
  fireEvent.click(screen.getByRole('menuitem', { name: /Delete clip/ }));
  const dialog = screen.getByRole('dialog');
  const confirm = within(dialog).getByRole('button', { name: 'Delete clip' });
  fireEvent.click(confirm);
  expect(dialog).toHaveTextContent(/Removing/);
  expect(
    within(dialog).queryByRole('button', { name: 'Delete clip' }),
  ).toBeNull();
  fireEvent(dialog, new Event('cancel'));
  expect(screen.getByRole('button', { name: 'Play clip' })).toBeDisabled();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  await act(async () => {
    finish(new Response(null, { status: 204 }));
    await Promise.resolve();
  });
  await act(async () => {
    list(page());
    await Promise.resolve();
  });
  expect(screen.queryByText('Porch')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled(),
  );
  expect(screen.queryByText('Porch')).toBeNull();
  expect(screen.getByText(/Removed from Clips/)).toBeVisible();
});

it('discards a removal response after changing accounts', async () => {
  const page = (cameraName: string) =>
    Response.json({
      recordings: [
        { id: 'shared', deviceName: 'Phone', cameraName, status: 'failed' },
      ],
    });
  let finish!: (response: Response) => void;
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(page('First home'))
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce(page('Second home')),
  );
  localStorage.setItem('first', '["shared"]');
  const view = render(
    <RecordingLibrary key="first" canDelete bookmarkStorageKey="first" />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }),
  );
  view.rerender(<RecordingLibrary key="second" bookmarkStorageKey="second" />);
  await screen.findByText('Second home');
  await act(async () => {
    finish(new Response(null, { status: 204 }));
    await Promise.resolve();
  });
  expect(screen.getByText('Second home')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  expect(screen.queryByText(/removed from Clips/)).toBeNull();
  expect(localStorage.getItem('first')).toBe('["shared"]');
});
