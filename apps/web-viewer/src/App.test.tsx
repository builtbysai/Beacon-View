import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { App } from './App';

beforeAll(async () => {
  // Keep cold Vite transforms outside the DOM query deadlines. App still
  // renders the real lazy screens through Suspense.
  await Promise.all([
    import('./CameraBrowser'),
    import('./FavoriteCameraCard'),
    import('./BrowserCameraMode'),
    import('./SettingsPage'),
  ]);
});

beforeEach(() => {
  // Most tests exercise post-splash behavior; the splash itself has its own
  // dedicated test below, which clears this first.
  localStorage.setItem('beacon.splash.seen.v1', 'true');
});

it('recovers from a broken bookmark and restores the previous page on Back', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
  );
  window.history.replaceState({}, '', '/trust');
  render(<App />);
  const title = document.title;
  window.history.pushState({}, '', '/devices/%ZZ?token=private-example');
  fireEvent(window, new PopStateEvent('popstate'));
  expect(screen.getByRole('link', { name: 'Go to Home' })).toHaveAttribute(
    'href',
    '/',
  );
  expect(document.body.textContent).not.toContain('private-example');
  window.history.back();
  await waitFor(() => expect(document.title).toBe(title));
  expect(screen.queryByRole('link', { name: 'Go to Home' })).toBeNull();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.cookie = 'beacon_csrf=; Max-Age=0; path=/';
  window.history.replaceState({}, '', '/');
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

class TestSocket {
  static instance: TestSocket | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onopen: (() => void) | null = null;

  constructor() {
    TestSocket.instance = this;
  }

  close() {}

  emit(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) } as MessageEvent);
  }
}

describe('App', () => {
  it('refreshes camera inventory on foreground return and ignores an older response after a newer device event', async () => {
    window.history.replaceState({}, '', '/cameras');
    vi.stubGlobal('WebSocket', TestSocket);
    const camera = {
      credentialRevoked: false,
      deviceId: 'd',
      deviceName: 'Initial camera',
      id: 'c',
      lastSeenAt: null,
      name: 'Rear',
      online: true,
      platform: 'browser',
      enabled: true,
      streaming: false,
      viewerCount: 0,
      facing: 'rear',
    };
    let list = [camera];
    let delayNext = false;
    let finishOld: (() => void) | undefined;
    const response = (body: unknown) => ({
      ok: true,
      status: 200,
      json: () => Promise.resolve(body),
    });
    const fetch = vi.fn((path: string) => {
      if (path === '/api/auth/me')
        return Promise.resolve(
          response({
            user: { id: 'u', email: 'owner@example.com' },
            household: { id: 'h', role: 'owner' },
          }),
        );
      if (path === '/api/cameras') {
        if (delayNext) {
          delayNext = false;
          const snapshot = list;
          return new Promise<ReturnType<typeof response>>((resolve) => {
            finishOld = () => resolve(response({ cameras: snapshot }));
          });
        }
        return Promise.resolve(response({ cameras: list }));
      }
      if (path === '/api/devices')
        return Promise.resolve(response({ devices: [] }));
      return Promise.resolve(response({}));
    });
    vi.stubGlobal('fetch', fetch);
    await act(async () => {
      render(<App />);
      await Promise.resolve();
    });
    await screen.findByRole('button', { name: /View live: Initial camera/ });
    list = [{ ...camera, deviceName: 'Stale camera' }];
    delayNext = true;
    fireEvent(window, new Event('focus'));
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(finishOld).toBeDefined());
    expect(
      fetch.mock.calls.filter(([path]) => path === '/api/auth/me'),
    ).toHaveLength(2);
    list = [{ ...camera, deviceName: 'Fresh camera' }];
    await act(async () => {
      TestSocket.instance?.emit({
        type: 'device-management-changed',
        cameraId: 'c',
      });
      await Promise.resolve();
    });
    await screen.findByRole('button', { name: /View live: Fresh camera/ });
    await act(async () => {
      finishOld?.();
      await Promise.resolve();
    });
    expect(
      screen.queryByRole('button', { name: /View live: Stale camera/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /View live: Fresh camera/ }),
    ).toBeVisible();
  });

  it.each(['focus', 'socket'] as const)(
    'clears old camera inventory when %s authentication returns a different household',
    async (source) => {
      window.history.replaceState({}, '', '/cameras');
      vi.stubGlobal('WebSocket', TestSocket);
      let household = 'old';
      const response = (body: unknown) => ({
        ok: true,
        status: 200,
        json: () => Promise.resolve(body),
      });
      const camera = {
        credentialRevoked: false,
        deviceId: 'd',
        deviceName: 'Old household camera',
        id: 'c',
        lastSeenAt: null,
        name: 'Rear',
        online: true,
        platform: 'browser',
        enabled: true,
        streaming: false,
        viewerCount: 0,
        facing: 'rear',
      };
      vi.stubGlobal(
        'fetch',
        vi.fn((path: string) =>
          Promise.resolve(
            response(
              path === '/api/auth/me'
                ? {
                    user: { id: 'u', email: 'owner@example.com' },
                    household: { id: household, role: 'owner' },
                  }
                : path === '/api/cameras'
                  ? {
                      cameras:
                        household === 'old'
                          ? [camera]
                          : [
                              {
                                ...camera,
                                id: 'new',
                                deviceId: 'new-d',
                                deviceName: 'New household camera',
                              },
                            ],
                    }
                  : path === '/api/devices'
                    ? { devices: [] }
                    : {},
            ),
          ),
        ),
      );
      await act(async () => {
        render(<App />);
        await Promise.resolve();
      });
      await screen.findByRole('button', {
        name: /View live: Old household camera/,
      });
      household = 'new';
      await act(async () => {
        if (source === 'focus') fireEvent(window, new Event('focus'));
        else TestSocket.instance?.onclose?.({ code: 4002 } as CloseEvent);
        await Promise.resolve();
      });
      await screen.findByRole('button', {
        name: /View live: New household camera/,
      });
      expect(
        screen.queryByRole('button', {
          name: /View live: Old household camera/,
        }),
      ).not.toBeInTheDocument();
    },
  );

  it.each([
    undefined,
    { id: 'h', role: 'unexpected' },
    { id: '', role: 'owner' },
  ])(
    'does not grant owner controls when household membership is missing or invalid (%j)',
    async (invalidHousehold) => {
      let household: unknown = invalidHousehold;
      const fetch = vi.fn((path: string) =>
        Promise.resolve({
          json: () =>
            Promise.resolve(
              path === '/api/auth/me'
                ? { user: { id: 'u', email: 'member@example.com' }, household }
                : path === '/api/cameras'
                  ? { cameras: [] }
                  : path === '/api/devices'
                    ? { devices: [] }
                    : {},
            ),
          ok: true,
          status: 200,
        }),
      );
      vi.stubGlobal('fetch', fetch);
      render(<App />);
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Your household could not be loaded.',
      );
      expect(
        screen.queryByRole('button', { name: 'Add a device' }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Toggle Sidebar' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Sign out' }),
      ).toBeInTheDocument();
      household = { id: 'h', role: 'viewer' };
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      await screen.findAllByRole('button', { name: 'Toggle Sidebar' });
      expect(
        screen.queryByRole('button', { name: 'Add a device' }),
      ).not.toBeInTheDocument();
    },
  );

  it('fails closed if a signed-in owner refresh returns no household', async () => {
    let household: unknown = { id: 'h', role: 'owner' };
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string) =>
        Promise.resolve({
          json: () =>
            Promise.resolve(
              path === '/api/auth/me'
                ? { user: { id: 'u', email: 'owner@example.com' }, household }
                : path === '/api/cameras'
                  ? { cameras: [] }
                  : path === '/api/devices'
                    ? { devices: [] }
                    : {},
            ),
          ok: true,
          status: 200,
        }),
      ),
    );
    render(<App />);
    await screen.findAllByRole('button', { name: 'Toggle Sidebar' });
    household = undefined;
    fireEvent(window, new Event('focus'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your household could not be loaded.',
    );
    expect(
      screen.queryByRole('button', { name: 'Toggle Sidebar' }),
    ).not.toBeInTheDocument();
  });

  it('offers a retry instead of “Add your first device” when cameras fail to load', async () => {
    localStorage.setItem('beacon.splash.seen.v1', 'true');
    let camerasFail = true;
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string) => {
        const body =
          path === '/api/auth/me'
            ? {
                household: { id: 'h', role: 'owner' },
                user: { email: 'owner@example.com', id: 'u' },
              }
            : path === '/api/cameras'
              ? camerasFail
                ? {
                    error:
                      'Something went wrong on Beacon’s side. Try again in a moment.',
                  }
                : { cameras: [] }
              : path === '/api/devices'
                ? { devices: [] }
                : {};
        const failed = path === '/api/cameras' && camerasFail;
        return Promise.resolve({
          json: () => Promise.resolve(body),
          ok: !failed,
          status: failed ? 500 : 200,
        });
      }),
    );
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /cameras couldn’t be loaded/i,
    );
    expect(screen.queryByText('Add your first device')).not.toBeInTheDocument();
    camerasFail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText('Add your first device'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('explains an unreachable Beacon instead of showing sign-in, and retries', async () => {
    localStorage.setItem('beacon.splash.seen.v1', 'true');
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({
        json: () =>
          Promise.resolve({
            code: 'session_required',
            error: 'Authentication required',
          }),
        ok: false,
        status: 401,
      });
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /can’t reach beacon/i,
    );
    expect(
      screen.queryByRole('button', { name: /sign in/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(screen.queryByText(/can’t reach beacon/i)).not.toBeInTheDocument(),
    );
  });

  it('shows the one-time splash before sign-in, then remembers it was seen', async () => {
    localStorage.removeItem('beacon.splash.seen.v1');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: () =>
          Promise.resolve({
            code: 'session_required',
            error: 'Authentication required',
          }),
        ok: false,
        status: 401,
      }),
    );
    render(<App />);
    expect(
      await screen.findByRole('img', {
        name: /A spare phone rests in a stand/,
      }),
    ).toBeVisible();
    expect(screen.getByText(/Illustrative camera and viewer/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'How it works' })).toHaveAttribute(
      'href',
      '#how',
    );
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      '#download',
    );
    fireEvent.click(
      (await screen.findAllByRole('button', { name: /Open Beacon/ }))[0]!,
    );
    expect(localStorage.getItem('beacon.splash.seen.v1')).toBe('true');
    expect(
      await screen.findByRole('heading', {
        name: 'Sign in to Beacon.',
      }),
    ).toBeVisible();
  });

  it('returns from the sign-in brand to the landing even after the first visit', async () => {
    window.history.replaceState({}, '', '/sign-in');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: () =>
          Promise.resolve({ code: 'session_required', error: 'Sign in' }),
      }),
    );
    const auth = render(<App />);
    await screen.findByRole('form', { name: 'Password sign in' });
    const href = screen
      .getByRole('link', { name: 'Beacon View home' })
      .getAttribute('href');
    expect(href).toBe('/?landing=1');
    auth.unmount();
    window.history.replaceState({}, '', href);
    const landing = render(<App />);
    expect(
      await screen.findByRole('heading', {
        name: 'Turn a spare device into a camera.',
      }),
    ).toBeVisible();
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Open Beacon' }))[0]!,
    );
    expect(
      await screen.findByRole('form', { name: 'Password sign in' }),
    ).toBeVisible();
    expect(window.location.pathname).toBe('/sign-in');
    expect(window.location.search).toBe('');
    landing.unmount();
    render(<App />);
    expect(
      await screen.findByRole('form', { name: 'Password sign in' }),
    ).toBeVisible();
  });

  it('does not show the landing when the visitor is already signed in', async () => {
    window.history.replaceState({}, '', '/?landing=1');
    vi.stubGlobal(
      'fetch',
      vi.fn((path: string) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve(
              path === '/api/auth/me'
                ? {
                    user: { id: 'u', email: 'owner@example.com' },
                    household: { id: 'h', role: 'owner' },
                  }
                : path === '/api/cameras'
                  ? { cameras: [] }
                  : path === '/api/devices'
                    ? { devices: [] }
                    : {},
            ),
        }),
      ),
    );
    render(<App />);
    expect(
      await screen.findByRole('heading', {
        name: 'Add your first device',
      }),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', {
        name: 'Turn a spare device into a camera.',
      }),
    ).not.toBeInTheDocument();
  });

  it('offers downloads before the welcome screen and a direct sign-in route', async () => {
    localStorage.removeItem('beacon.splash.seen.v1');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: () =>
          Promise.resolve({ code: 'session_required', error: 'Sign in' }),
      }),
    );
    window.history.replaceState({}, '', '/downloads');
    const downloads = render(<App />);
    expect(await screen.findByRole('radio', { name: 'Android' })).toBeVisible();
    const href = screen
      .getByRole('link', { name: 'Sign in' })
      .getAttribute('href')!;
    downloads.unmount();
    window.history.replaceState({}, '', href);
    render(<App />);
    expect(
      await screen.findByRole('form', { name: 'Password sign in' }),
    ).toBeVisible();
  });
  it('keeps public installer downloads available during an account API outage', async () => {
    window.history.replaceState({}, '', '/downloads');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve(
          url === '/downloads/manifest.json'
            ? {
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
              }
            : {
                ok: false,
                status: 503,
                json: () => Promise.resolve({ error: 'Unavailable' }),
              },
        ),
      ),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Android' }));
    expect(
      await screen.findByRole('link', { name: 'Download for Android' }),
    ).toHaveAttribute('href', '/downloads/Beacon-test.apk');
  });
  it('shows the public trust page without requiring a session', async () => {
    window.history.replaceState({}, '', '/trust');
    vi.stubGlobal('fetch', vi.fn());
    render(<App />);

    expect(
      await screen.findByRole('heading', {
        name: 'Trust & privacy',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(/Clips are not end-to-end encrypted/),
    ).toBeVisible();
    expect(document.querySelector('#faq details')).toBeNull();
    expect(screen.getByText('Beacon does not keep')).toBeVisible();
    expect(
      screen.getAllByRole('link', { name: 'Return to Beacon' })[0],
    ).toHaveAttribute('href', '/');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps a one-time pairing link public and readable without an account session', async () => {
    window.history.replaceState({}, '', '/pair?code=ABCD234567');
    vi.stubGlobal('fetch', vi.fn());
    render(<App />);

    expect(
      await screen.findByRole('heading', {
        name: 'Connect this device as a camera.',
      }),
    ).toBeVisible();
    expect(screen.getByLabelText('Pairing code ABCD234567')).toHaveTextContent(
      'ABCD234567',
    );
    expect(
      vi
        .mocked(fetch)
        .mock.calls.every(([url]) => url === '/downloads/manifest.json'),
    ).toBe(true);
  });

  it('shows the empty camera state for an authenticated household', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          json: () =>
            Promise.resolve({
              household: { id: 'household-1', role: 'owner' },
              user: { email: 'owner@example.com', id: '1' },
            }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ cameras: [] }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ devices: [] }),
          ok: true,
          status: 200,
        }),
    );
    render(<App />);

    await screen.findByText('Add your first device');
    expect(screen.getByText('Add your first device')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Home' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      screen.getByRole('link', { name: 'Skip to content' }),
    ).toHaveAttribute('href', '#main-content');
    fireEvent.click(screen.getByRole('button', { name: 'Cameras' }));
    expect(screen.getByRole('heading', { name: 'Cameras' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Cameras' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(document.title).toBe('Cameras · Beacon');
  });

  it.each(['/sign-in', '/?landing=1'])(
    'shows Home immediately from ordinary auth route %s',
    async (route) => {
      window.history.replaceState({}, '', route);
      vi.stubGlobal('WebSocket', TestSocket);
      vi.stubGlobal(
        'fetch',
        vi.fn((path: string) =>
          Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve(
                path === '/api/auth/me'
                  ? {
                      user: { id: 'fresh', email: 'new@example.test' },
                      household: { id: 'h', role: 'owner' },
                    }
                  : path === '/api/cameras'
                    ? { cameras: [] }
                    : path === '/api/devices'
                      ? { devices: [] }
                      : {},
              ),
          }),
        ),
      );
      render(<App />);
      expect(
        await screen.findByRole('heading', {
          name: 'Add your first device',
        }),
      ).toBeVisible();
    },
  );

  it('opens camera setup directly and returns to Home', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }));
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const responses: Record<string, object> = {
          '/api/auth/me': {
            household: { id: 'h', role: 'owner' },
            user: { email: 'owner@example.com', id: 'u' },
          },
          '/api/cameras': { cameras: [] },
          '/api/devices': { devices: [] },
          '/api/account/households': { households: [] },
          '/api/household/sharing': { invitations: [], members: [] },
          '/api/household/guest-links': { guestLinks: [] },
          '/api/notification-preferences': { preferences: [] },
          '/api/motion-retention': { days: 30 },
          '/api/drive/status': { connected: false, configured: true },
          '/api/account/sessions': { sessions: [] },
          '/api/access-history': { events: [] },
        };
        return Promise.resolve({
          json: () => Promise.resolve(responses[url] ?? {}),
          ok: true,
          status: 200,
        });
      }),
    );
    render(<App />);
    await screen.findByText('Add your first device');
    expect(screen.queryByText('Quick tour')).toBeNull();
    expect(screen.queryByText('Device setup guide')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a device' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Trust & privacy' }),
    ).toHaveAttribute('href', '/trust');
    fireEvent.click(
      screen.getByRole('button', { name: 'Use this device as a camera' }),
    );
    expect(window.location.pathname).toBe('/camera-mode');
    expect(window.location.search).toBe('?device=this');
    expect(
      await screen.findByRole('heading', { name: 'Use this device' }),
    ).toBeVisible();
    window.history.pushState({}, '', '/');
    fireEvent(window, new PopStateEvent('popstate'));
    await screen.findByText('Add your first device');
    expect(screen.queryByText('Quick tour')).toBeNull();
  });

  it('tells a viewer with no camera grants to ask for access, not to add a camera', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve(
              url === '/api/auth/me'
                ? {
                    household: { id: 'household-1', role: 'viewer' },
                    user: { id: 'member', email: 'member@example.com' },
                  }
                : url === '/api/cameras'
                  ? { cameras: [] }
                  : { devices: [] },
            ),
        }),
      ),
    );
    render(<App />);
    expect(
      await screen.findByText('No cameras shared with you yet'),
    ).toBeVisible();
    expect(
      screen.getByText(/Ask the household owner or an admin/),
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /Add (a )?device/i }),
    ).not.toBeInTheDocument();
  });

  it("applies a /join link's stashed invitation once signed in, then clears it", async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    window.sessionStorage.setItem('beacon_pending_invite', 'invite-token-abc');
    const fetchMock = vi
      .fn<(url: string, init?: RequestInit) => Promise<unknown>>()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (url === '/api/household/invitations/preview') {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                invitedEmail: 'member@example.com',
                invitedBy: 'Fixture owner',
                access: 'View shared cameras',
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              }),
          });
        }
        if (url === '/api/household/invitations/accept') {
          expect(init?.body).toBe(
            JSON.stringify({ token: 'invite-token-abc' }),
          );
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ householdId: 'household-2' }),
          });
        }
        if (url === '/api/account/household')
          return Promise.resolve({
            ok: true,
            status: 204,
            json: () => Promise.resolve({}),
          });
        if (url === '/api/auth/me')
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                household: { id: 'household-2', role: 'viewer' },
                user: { id: 'member', email: 'member@example.com' },
              }),
          });
        if (url === '/api/cameras')
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ cameras: [] }),
          });
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ devices: [] }),
        });
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    const join = await screen.findByRole('button', { name: 'Join household' });
    // Opening the link asks; it never joins by itself.
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/household/invitations/accept',
      expect.anything(),
    );
    await waitFor(() => expect(join).toBeEnabled());
    fireEvent.click(join);

    expect(await screen.findByText('You joined the household.')).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/household/invitations/accept',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/household',
      expect.objectContaining({
        body: JSON.stringify({ householdId: 'household-2' }),
        method: 'PUT',
      }),
    );
    expect(window.sessionStorage.getItem('beacon_pending_invite')).toBeNull();
  });

  it.each([
    { status: 400, wrongAccount: false },
    { status: 200, wrongAccount: true },
  ])(
    'blocks join when the invitation is unavailable or belongs to another account',
    async ({ status, wrongAccount }) => {
      window.sessionStorage.setItem('beacon_pending_invite', 'fixture-invite');
      const validDetails = {
        invitedEmail: wrongAccount
          ? 'someone-else@example.com'
          : 'member@example.com',
        invitedBy: 'Fixture owner',
        access: 'View shared cameras',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
      const fetchMock = vi.fn((url: string) =>
        Promise.resolve({
          ok:
            url === '/api/household/invitations/preview'
              ? status === 200
              : true,
          status: url === '/api/household/invitations/preview' ? status : 200,
          json: () =>
            Promise.resolve(
              url === '/api/auth/me'
                ? {
                    household: { id: 'h', role: 'viewer' },
                    user: { id: 'u', email: 'member@example.com' },
                  }
                : url === '/api/household/invitations/preview'
                  ? status === 200
                    ? validDetails
                    : { error: 'Invitation unavailable' }
                  : url === '/api/cameras'
                    ? { cameras: [] }
                    : { devices: [] },
            ),
        }),
      );
      vi.stubGlobal('fetch', fetchMock);
      render(<App />);
      expect(
        await screen.findByRole('heading', { name: 'Invitation unavailable' }),
      ).toBeVisible();
      expect(
        screen.queryByRole('button', { name: 'Join household' }),
      ).not.toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalledWith(
        '/api/household/invitations/accept',
        expect.anything(),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(
        screen.queryByRole('heading', { name: 'Invitation unavailable' }),
      ).not.toBeInTheDocument();
    },
  );

  it('requires a verified preview, allows retry after a temporary error and never auto-accepts', async () => {
    window.sessionStorage.setItem('beacon_pending_invite', 'fixture-invite');
    let resolvePreview: ((value: unknown) => void) | undefined;
    let previewCalls = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url === '/api/household/invitations/preview') {
        previewCalls += 1;
        if (previewCalls === 1)
          return new Promise((resolve) => {
            resolvePreview = resolve;
          });
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              invitedEmail: 'member@example.com',
              invitedBy: 'Fixture owner',
              access: 'View shared cameras',
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve(
            url === '/api/auth/me'
              ? {
                  household: { id: 'h', role: 'viewer' },
                  user: { id: 'u', email: 'member@example.com' },
                }
              : url === '/api/cameras'
                ? { cameras: [] }
                : { devices: [] },
          ),
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    expect(
      await screen.findByRole('button', { name: 'Join household' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeEnabled();
    act(() => {
      resolvePreview?.({
        ok: false,
        status: 503,
        json: () => Promise.resolve({ error: 'Temporary failure' }),
      });
    });
    expect(
      await screen.findByRole('button', { name: 'Try again' }),
    ).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: 'Join household' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('button', { name: 'Join household' }),
    ).toBeEnabled();
    expect(fetchMock).not.toHaveBeenCalledWith(
      '/api/household/invitations/accept',
      expect.anything(),
    );
  });

  it('keeps trust readable when reached with an active household session', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve(
              url === '/api/auth/me'
                ? {
                    household: { id: 'household-1', role: 'owner' },
                    user: { id: 'owner', email: 'owner@example.com' },
                  }
                : url === '/api/cameras'
                  ? { cameras: [] }
                  : { devices: [] },
            ),
        }),
      ),
    );
    render(<App />);
    await screen.findByText('Add your first device');
    act(() => {
      window.history.pushState({}, '', '/trust');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(
      screen.getByRole('heading', {
        name: 'Trust & privacy',
      }),
    ).toBeVisible();
    expect(screen.queryByText('Welcome to Beacon')).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'Back to Settings' })[0],
    ).toHaveAttribute('href', '/settings?section=privacy');
  });

  it('prevents duplicate password submissions and recovers after an error', async () => {
    let failLogin!: (value: unknown) => void;
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      url === '/api/auth/me'
        ? Promise.resolve({
            ok: false,
            status: 401,
            json: () => Promise.resolve({ error: 'Authentication required' }),
          })
        : new Promise((resolve) => {
            failLogin = resolve;
          }),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    await screen.findByRole('form', { name: 'Password sign in' });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'owner@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'test-password-only' },
    });
    const form = screen.getByRole('form', { name: 'Password sign in' });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
    expect(
      fetchMock.mock.calls.filter((call) => call[0] === '/api/auth/login'),
    ).toHaveLength(1);
    act(() =>
      failLogin({
        ok: false,
        status: 401,
        json: () => Promise.resolve({ error: 'Invalid email or password' }),
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'That email and password don’t match',
    );
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  it('explains privacy and blocks camera-card activation even when stale presence is online', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve(
              url === '/api/auth/me'
                ? {
                    household: { id: 'household-1', role: 'owner' },
                    user: { id: 'owner', email: 'owner@example.com' },
                  }
                : url === '/api/devices'
                  ? { devices: [] }
                  : {
                      cameras: [
                        {
                          id: 'private-camera',
                          deviceId: 'phone',
                          deviceName: 'Hallway phone',
                          name: 'Rear camera',
                          online: true,
                          enabled: true,
                          credentialRevoked: false,
                          privacyMode: true,
                          streaming: true,
                          viewerCount: 0,
                          lastSeenAt: 'broken',
                        },
                        {
                          id: 'offline-camera',
                          deviceId: 'porch',
                          deviceName: 'Porch',
                          name: 'Front',
                          online: false,
                          enabled: true,
                          credentialRevoked: false,
                          streaming: false,
                          viewerCount: 0,
                          lastSeenAt: '2099-01-01T00:00:00Z',
                        },
                      ],
                    },
            ),
        }),
      ),
    );
    // This fixture resolves its initial requests immediately. Flush the React
    // updates before querying the real, lazily loaded favorites screen.
    await act(async () => {
      render(<App />);
      await Promise.resolve();
    });
    const open = await screen.findByRole('button', {
      name: /View live: Hallway phone/,
    });
    expect(open).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('button', { name: /Offline.*Porch/ }),
    ).toBeDisabled();
    expect(screen.queryByText(/Reconnect required|Needs pairing/)).toBeNull();
    expect(screen.queryByText('Just now')).toBeNull();
    expect(screen.queryByText(/Reconnect it to restore/)).toBeNull();
    expect(screen.getAllByText('Privacy on')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Favorites' })).toBeVisible();
    fireEvent.click(
      screen.getByRole('button', { name: 'Hallway phone options' }),
    );
    expect(
      screen.getByRole('menuitem', { name: 'Open live view' }),
    ).toBeDisabled();
    const settings = screen.getByRole('menuitem', { name: 'Camera settings' });
    expect(settings).toHaveFocus();
    fireEvent.keyDown(settings, { key: 'Escape' });
    expect(
      screen.getByRole('button', { name: 'Hallway phone options' }),
    ).toHaveFocus();
    fireEvent.click(open);
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByText('Connecting to camera')).not.toBeInTheDocument();
  });

  it('completes pairing, closes the wizard, and highlights the new camera', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({
        json: () =>
          Promise.resolve({
            household: { id: 'household-1', role: 'owner' },
            user: { email: 'owner@example.com', id: '1' },
          }),
        ok: true,
        status: 200,
      })
      .mockResolvedValueOnce({
        json: () => Promise.resolve({ cameras: [] }),
        ok: true,
        status: 200,
      })
      .mockResolvedValueOnce({
        json: () => Promise.resolve({ devices: [] }),
        ok: true,
        status: 200,
      })
      // The page looks up the published downloads as it opens, then asks for a code.
      .mockResolvedValueOnce({ json: () => Promise.resolve({}), ok: false })
      .mockResolvedValueOnce({
        json: () => Promise.resolve({ code: 'ABCD2345' }),
        ok: true,
        status: 201,
      })
      .mockResolvedValueOnce({
        json: () =>
          Promise.resolve({
            cameras: [
              {
                credentialRevoked: false,
                deviceId: 'device-1',
                deviceName: 'Android Camera',
                id: 'camera-public-id',
                lastSeenAt: new Date().toISOString(),
                name: 'Rear camera',
                online: true,
                platform: 'android',
                enabled: true,
                streaming: false,
                viewerCount: 0,
                facing: 'rear',
              },
            ],
          }),
        ok: true,
        status: 200,
      })
      .mockResolvedValueOnce({
        json: () => Promise.resolve({ devices: [] }),
        ok: true,
        status: 200,
      });
    vi.stubGlobal('fetch', fetch);
    render(<App />);

    await screen.findByText('Add your first device');
    fireEvent.click(screen.getByRole('button', { name: 'Add device' }));
    fireEvent.click(
      await screen.findByRole(
        'button',
        { name: /Another device/i },
        { timeout: 8_000 },
      ),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Show pairing code' }),
    );
    expect(await screen.findByText('ABCD2345')).toBeVisible();
    vi.useFakeTimers();
    await act(async () => {
      TestSocket.instance?.emit({
        cameraId: 'camera-public-id',
        pairingState: 'completed',
        type: 'camera-paired',
      });
      await Promise.resolve();
    });
    expect(screen.getByText(/A new camera is connected/)).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(900));
    expect(screen.getByText('Android Camera')).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('opens a device detail with its child camera sources', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        json: () =>
          Promise.resolve({
            household: { id: 'household-1', role: 'owner' },
            user: { email: 'owner@example.com', id: 'owner' },
          }),
        ok: true,
        status: 200,
      })
      .mockResolvedValueOnce({
        json: () =>
          Promise.resolve({
            cameras: [
              {
                canRemove: true,
                credentialRevoked: false,
                deviceId: 'device-1',
                deviceName: 'Pixel',
                enabled: true,
                facing: 'rear',
                id: 'rear-camera',
                lastSeenAt: new Date().toISOString(),
                name: 'Rear camera',
                online: true,
                platform: 'android',
                streaming: false,
                viewerCount: 2,
              },
            ],
          }),
        ok: true,
        status: 200,
      })
      .mockResolvedValueOnce({
        json: () =>
          Promise.resolve({
            devices: [
              {
                batteryCharging: true,
                batteryPercent: 82,
                healthReportedAt: new Date().toISOString(),
                canRemove: true,
                deviceType: 'phone',
                enabled: true,
                id: 'device-1',
                lastSeenAt: new Date().toISOString(),
                name: 'Pixel',
                online: true,
                platform: 'android',
                revoked: false,
                softwareVersion: '0.0.0',
              },
            ],
          }),
        ok: true,
        status: 200,
      });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await screen.findByText('Pixel');
    fireEvent.click(screen.getByRole('button', { name: 'Cameras' }));
    const catalog = screen.getByLabelText('Your cameras');
    const search = await screen.findByRole('searchbox', {
      name: 'Search cameras',
    });
    fireEvent.change(search, { target: { value: 'Pixel' } });
    expect(
      screen.getByRole('button', { name: 'Pixel options' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /View live: Pixel/ }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Pixel options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Camera settings' }));

    expect(screen.getByRole('dialog', { name: 'Pixel' })).toBeVisible();
    expect(screen.getByLabelText('Your cameras')).toBe(catalog);
    expect(screen.getByRole('searchbox', { name: 'Search cameras' })).toBe(
      search,
    );
    expect(search).toHaveValue('Pixel');
    expect(
      screen.getByRole('button', { name: /View live: Pixel/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pixel' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Close camera settings' }),
    ).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Privacy' })).toBeVisible();
    const health = screen.getByLabelText('Device health');
    expect(within(health).getByText('Online')).toBeVisible();
    expect(within(health).getByText('2')).toBeVisible();
    expect(screen.getByText('82% · charging')).toBeVisible();
    expect(screen.getByText('Rear camera')).toBeVisible();
    expect(window.location.pathname).toBe('/cameras/device-1/settings');
    expect(
      screen.queryByRole('button', { name: 'Disable device' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Restart device session' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Revoke device' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Capabilities')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove camera' }));
    expect(
      await screen.findByRole('heading', { name: 'Remove Pixel?' }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('heading', { name: 'Remove Pixel?' }),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url, init]) => {
        const options = init as RequestInit | undefined;
        return url === '/api/devices/device-1' && options?.method === 'DELETE';
      }),
    ).toBe(false);
    expect(
      screen.getByRole('switch', { name: 'Device privacy' }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole('button', { name: 'Close camera settings' }),
    );
    await waitFor(() => expect(window.location.pathname).toBe('/cameras'));
    expect(screen.queryByRole('dialog', { name: 'Pixel' })).toBeNull();
    expect(screen.getByLabelText('Your cameras')).toBe(catalog);
    expect(search).toHaveValue('Pixel');
    fireEvent.click(screen.getByRole('button', { name: /View live: Pixel/ }));
    const liveView = await screen.findByRole('main');
    fireEvent.click(screen.getByRole('button', { name: 'Camera settings' }));
    expect(screen.getByRole('dialog', { name: 'Pixel' })).toBeVisible();
    expect(screen.getByRole('main')).toBe(liveView);
    fireEvent.click(
      screen.getByRole('button', { name: 'Close camera settings' }),
    );
    await waitFor(() =>
      expect(window.location.pathname).toBe('/cameras/rear-camera'),
    );
    expect(screen.getByRole('main')).toBe(liveView);
  });

  it('renames and removes a camera from the Cameras grid', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    let cameras = [
      {
        canRemove: true,
        credentialRevoked: false,
        deviceId: 'device-1',
        deviceName: 'Pixel',
        enabled: true,
        facing: 'rear',
        id: 'rear-camera',
        lastSeenAt: new Date().toISOString(),
        name: 'Rear camera',
        online: true,
        platform: 'android',
        streaming: false,
        viewerCount: 0,
      },
    ];
    let devices = [
      {
        canRemove: true,
        deviceType: 'phone',
        enabled: true,
        id: 'device-1',
        lastSeenAt: new Date().toISOString(),
        name: 'Pixel',
        online: true,
        platform: 'android',
        revoked: false,
      },
    ];
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (url === '/api/auth/me') {
          return Promise.resolve({
            json: () =>
              Promise.resolve({
                household: { id: 'household-1', role: 'owner' },
                user: { email: 'owner@example.com', id: 'owner' },
              }),
            ok: true,
            status: 200,
          });
        }
        if (url === '/api/devices' && (!init || init.method === undefined)) {
          return Promise.resolve({
            json: () => Promise.resolve({ devices }),
            ok: true,
            status: 200,
          });
        }
        if (url === '/api/devices/device-1' && init?.method === 'PATCH') {
          devices = [{ ...devices[0]!, name: 'Kitchen Pixel' }];
          cameras = cameras.map((camera) =>
            camera.deviceId === 'device-1'
              ? { ...camera, deviceName: 'Kitchen Pixel' }
              : camera,
          );
          return Promise.resolve({
            json: () => Promise.resolve(undefined),
            ok: true,
            status: 204,
          });
        }
        if (url === '/api/devices/device-1' && init?.method === 'DELETE') {
          devices = [];
          cameras = [];
          return Promise.resolve({
            json: () => Promise.resolve(undefined),
            ok: true,
            status: 204,
          });
        }
        if (url === '/api/cameras') {
          return Promise.resolve({
            json: () => Promise.resolve({ cameras }),
            ok: true,
            status: 200,
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Cameras' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Pixel options' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = screen.getByRole('textbox', { name: 'Rename Pixel' });
    fireEvent.change(input, { target: { value: 'Kitchen Pixel' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await screen.findByText('Kitchen Pixel');

    fireEvent.click(
      screen.getByRole('button', { name: 'Kitchen Pixel options' }),
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove camera' }));
    expect(
      await screen.findByRole('heading', {
        name: /Remove Kitchen Pixel/,
      }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Remove camera' }));
    expect(await screen.findByText('No cameras yet.')).toBeVisible();
  });

  it('shows privacy-preserving motion metadata in the Events page', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({
          json: () =>
            Promise.resolve({
              household: { id: 'household-1', role: 'owner' },
              user: { email: 'owner@example.com', id: '1' },
            }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ cameras: [] }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ devices: [] }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () =>
            Promise.resolve({
              events: [
                {
                  cameraId: 'camera-1',
                  cameraName: 'Rear camera',
                  confidence: 0.42,
                  deviceName: 'Hallway phone',
                  id: 'event-0',
                  occurredAt: new Date(Date.now() - 60_000).toISOString(),
                },
              ],
            }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ events: [], total: 0 }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () =>
            Promise.resolve({
              events: [
                {
                  cameraId: 'camera-2',
                  cameraName: 'Front camera',
                  confidence: 0.55,
                  deviceName: 'Kitchen phone',
                  id: 'event-2',
                  occurredAt: new Date().toISOString(),
                },
              ],
            }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ events: [], total: 0 }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({}),
          ok: true,
          status: 204,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ events: [], nextCursor: null }),
          ok: true,
          status: 200,
        })
        .mockResolvedValueOnce({
          json: () => Promise.resolve({ events: [], total: 0 }),
          ok: true,
          status: 200,
        }),
    );
    render(<App />);
    await screen.findByText('Add your first device');
    fireEvent.click(screen.getByRole('button', { name: 'Activity' }));

    expect(
      await screen.findByText('Hallway phone', { selector: 'b' }),
    ).toBeVisible();
    fireEvent.click(screen.getByText('Hallway phone', { selector: 'b' }));
    expect(screen.getAllByText(/42%/)[0]).toBeVisible();
    expect(screen.getByText(/A motion event does not mean/i)).toBeVisible();
    // The household currently has no paired cameras (these events are
    // historical), so there is nothing to build a camera picker from.

    expect(screen.getByLabelText('Filter activity by time')).toBeVisible();
    await act(async () => {
      TestSocket.instance?.emit({
        cameraId: 'camera-2',
        type: 'motion-event-created',
      });
      await Promise.resolve();
    });
    expect(await screen.findByText('Kitchen phone')).toBeVisible();

    expect(
      window.localStorage.getItem('beacon_motion_filters_1_household-1:time'),
    ).toBe('24');
    fireEvent.click(
      screen.getByRole('button', { name: 'Clear motion history' }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Clear history' }),
    );
    await waitFor(() =>
      expect(screen.getByText('No activity yet.')).toBeVisible(),
    );
  });

  it('returns to Events, not Cameras, when Back is pressed after opening a camera from a motion event', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve({
          json: () =>
            Promise.resolve(
              url === '/api/auth/me'
                ? {
                    household: { id: 'household-1', role: 'owner' },
                    user: { email: 'owner@example.com', id: '1' },
                  }
                : url === '/api/devices'
                  ? { devices: [] }
                  : url === '/api/drive/status'
                    ? { recordingsConnected: false }
                    : url === '/api/recordings'
                      ? { recordings: [] }
                      : url.startsWith('/api/motion-events')
                        ? {
                            events: [
                              {
                                cameraId: 'camera-1',
                                cameraName: 'Rear camera',
                                confidence: 0.5,
                                deviceName: 'Hallway phone',
                                id: 'event-1',
                                occurredAt: new Date().toISOString(),
                              },
                            ],
                            nextCursor: null,
                          }
                        : url.startsWith('/api/activity')
                          ? { events: [], total: 0 }
                          : {
                              cameras: [
                                {
                                  credentialRevoked: false,
                                  deviceId: 'phone-1',
                                  deviceName: 'Hallway phone',
                                  enabled: true,
                                  id: 'camera-1',
                                  lastSeenAt: null,
                                  name: 'Rear camera',
                                  online: true,
                                  privacyMode: false,
                                  streaming: false,
                                  viewerCount: 0,
                                },
                              ],
                            },
            ),
          ok: true,
          status: 200,
        }),
      ),
    );
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Activity' }));
    fireEvent.click(
      await screen.findByText('Hallway phone', { selector: 'b' }),
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Open Hallway phone',
      }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Hallway phone' }),
    ).toBeVisible();
    expect(window.location.pathname).toBe('/cameras/camera-1');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect((await screen.findAllByText('Activity')).length).toBeGreaterThan(0);

    expect(window.location.pathname).toBe('/events');
  });

  it.each(['owner', 'admin', 'viewer', 'guest'] as const)(
    'makes connection diagnostics discoverable only for %s according to the existing role policy',
    async (role) => {
      vi.stubGlobal('WebSocket', TestSocket);
      vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }));
      const fetch = vi.fn((url: string) => {
        const responses: Record<string, object> = {
          '/api/auth/me': {
            household: { id: 'h', role },
            user: { email: 'member@example.com', id: 'u' },
          },
          '/api/cameras': { cameras: [] },
          '/api/devices': { devices: [] },
          '/api/account/households': { households: [] },
          '/api/household/sharing': { invitations: [], members: [] },
          '/api/household/guest-links': { guestLinks: [] },
          '/api/notification-preferences': { preferences: [] },
          '/api/motion-retention': { days: 30 },
          '/api/drive/status': {
            connected: false,
            configured: true,
            recordingsConnected: false,
          },
          '/api/account/sessions': { sessions: [] },
          '/api/access-history': { events: [] },
          '/api/diagnostics': { cameras: [], devices: [] },
        };
        return Promise.resolve({
          json: () => Promise.resolve(responses[url] ?? {}),
          ok: true,
          status: 200,
        });
      });
      vi.stubGlobal('fetch', fetch);
      window.history.replaceState({}, '', '/settings');
      render(<App />);
      await screen.findByRole('heading', { name: 'Viewing' });
      expect(screen.queryByText('Device setup guide')).toBeNull();
      expect(fetch.mock.calls.some(([url]) => url === '/api/diagnostics')).toBe(
        false,
      );
      if (role === 'owner' || role === 'admin') {
        fireEvent.click(
          screen.getByRole('button', { name: 'Check connection' }),
        );
        expect(
          await screen.findByRole('heading', {
            name: 'Connection details',
            level: 2,
          }),
        ).toBeVisible();
        expect(await screen.findByText('No devices connected.')).toBeVisible();
        expect(window.location.pathname).toBe('/diagnostics');
        expect(
          fetch.mock.calls.some(([url]) => url === '/api/diagnostics'),
        ).toBe(true);
        window.history.back();
        await screen.findByRole('heading', { name: 'Viewing' });
        expect(window.location.pathname).toBe('/settings');
      } else {
        expect(
          screen.queryByRole('button', { name: 'Check connection' }),
        ).toBeNull();
        window.history.pushState({}, '', '/diagnostics');
        fireEvent(window, new PopStateEvent('popstate'));
        expect(
          await screen.findByText(
            /Connection details are available to household owners and admins/,
          ),
        ).toBeVisible();
        expect(
          fetch.mock.calls.some(([url]) => url === '/api/diagnostics'),
        ).toBe(false);
        fireEvent.click(
          screen.getByRole('button', { name: 'Back to settings' }),
        );
        await screen.findByRole('heading', { name: 'Viewing' });
        expect(window.location.pathname + window.location.search).toBe(
          '/settings?section=viewing',
        );
      }
    },
  );

  it('tracks the active Settings section in the URL so browser back steps between them', async () => {
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve({
          json: () =>
            Promise.resolve(
              url === '/api/auth/me'
                ? {
                    household: { id: 'household-1', role: 'owner' },
                    user: { email: 'owner@example.com', id: '1' },
                  }
                : url === '/api/devices'
                  ? { devices: [] }
                  : url === '/api/account/households'
                    ? { households: [] }
                    : url === '/api/household/sharing'
                      ? { invitations: [], members: [] }
                      : url === '/api/household/guest-links'
                        ? { guestLinks: [] }
                        : url === '/api/notification-preferences'
                          ? { preferences: [] }
                          : url === '/api/motion-retention'
                            ? { days: 30 }
                            : url === '/api/drive/status'
                              ? {
                                  connected: false,
                                  configured: true,
                                  recordingsConnected: false,
                                  providerEmail: null,
                                  updatedAt: null,
                                }
                              : url === '/api/account/sessions'
                                ? { sessions: [] }
                                : url === '/api/access-history'
                                  ? { events: [] }
                                  : { cameras: [] },
            ),
          ok: true,
          status: 200,
        }),
      ),
    );
    render(<App />);
    await screen.findByText('Add your first device');

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(
      await screen.findByRole(
        'heading',
        { name: 'Household' },
        { timeout: 8_000 },
      ),
    ).toBeVisible();
    expect(window.location.pathname + window.location.search).toBe('/settings');

    expect(
      within(
        screen.getByRole('navigation', { name: 'Settings sections' }),
      ).queryByRole('link', { name: /^Privacy$/ }),
    ).toBeNull();
    expect(
      within(document.getElementById('account')!).getByRole('link', {
        name: /Trust & privacy/,
      }),
    ).toHaveAttribute('href', '/trust?from=settings');
    fireEvent.click(await screen.findByRole('link', { name: /^Account$/ }));
    expect(window.location.pathname + window.location.search).toBe(
      '/settings?section=account',
    );

    // Browser Back skips pushRoute. Forward should still find the user's
    // last position within the section, even when the URL contains an anchor.
    const main = document.getElementById('main-content')!;
    main.scrollTop = 690;
    fireEvent.scroll(main);
    await waitFor(() =>
      expect((history.state as { beaconScroll?: number }).beaconScroll).toBe(
        690,
      ),
    );
    window.history.back();
    await waitFor(() =>
      expect(window.location.pathname + window.location.search).toBe(
        '/settings',
      ),
    );
    window.history.forward();
    await waitFor(() =>
      expect(window.location.search).toBe('?section=account'),
    );
    await waitFor(() => expect(main.scrollTop).toBe(690));
  });

  it.each(['same', 'ended', 'rotated', 'csrf-rejected', 'retry-fails'])(
    'guards deletion retries (%s session)',
    checkDeletion,
  );

  async function checkDeletion(session: string) {
    document.cookie = 'beacon_csrf=synthetic-original; path=/';
    let finishReauth!: (response: Response) => void;
    const reauth = new Promise<Response>((resolve) => {
      finishReauth = resolve;
    });
    vi.stubGlobal('WebSocket', TestSocket);
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }));
    let deletionAttempts = 0;
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, init?: RequestInit) => {
        if (url === '/api/auth/me')
          return Promise.resolve({
            json: () =>
              Promise.resolve({
                household: { id: 'household-1', role: 'owner' },
                user: { email: 'owner@example.com', id: '1' },
              }),
            ok: true,
            status: 200,
          });
        if (url === '/api/cameras')
          return Promise.resolve({
            json: () => Promise.resolve({ cameras: [] }),
            ok: true,
            status: 200,
          });
        if (url === '/api/devices')
          return Promise.resolve({
            json: () => Promise.resolve({ devices: [] }),
            ok: true,
            status: 200,
          });
        if (url === '/api/account' && init?.method === 'DELETE') {
          deletionAttempts += 1;
          return Promise.resolve(
            deletionAttempts === 1 || session === 'retry-fails'
              ? {
                  json: () =>
                    Promise.resolve({
                      error:
                        session === 'csrf-rejected'
                          ? 'CSRF validation failed'
                          : 'Sign in again, then retry account deletion within 10 minutes',
                    }),
                  ok: false,
                  status: 403,
                }
              : {
                  json: () => Promise.resolve(undefined),
                  ok: true,
                  status: 204,
                },
          );
        }
        if (url === '/api/account/reauth') return reauth;
        const payload =
          url === '/api/account/households'
            ? { households: [] }
            : url === '/api/household/sharing'
              ? { invitations: [], members: [] }
              : url === '/api/household/guest-links'
                ? { guestLinks: [] }
                : url === '/api/notification-preferences'
                  ? { preferences: [] }
                  : url === '/api/motion-retention'
                    ? { days: 30 }
                    : url === '/api/drive/status'
                      ? {
                          connected: false,
                          configured: true,
                          recordingsConnected: false,
                        }
                      : url === '/api/account/sessions'
                        ? { sessions: [] }
                        : url === '/api/access-history'
                          ? { events: [] }
                          : url.startsWith('/api/motion-events')
                            ? { events: [], nextCursor: null }
                            : { events: [], total: 0 };
        return Promise.resolve({
          json: () => Promise.resolve(payload),
          ok: true,
          status: 200,
        });
      });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }));
    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete account' }),
    );
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      }),
    );
    expect(deletionAttempts).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/clips may remain in Google Drive/i)).toBeVisible();
    const confirm = dialog.getByRole('button', { name: 'Delete account' });
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    if (session === 'csrf-rejected') {
      await waitFor(() =>
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
      );
      expect(deletionAttempts).toBe(1);
      expect(
        fetchMock.mock.calls.some(([url]) => url === '/api/account/reauth'),
      ).toBe(false);
      return;
    }
    expect(
      await screen.findByRole('heading', { name: 'Confirm it’s you' }),
    ).toBeVisible();

    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'correct horse battery staple' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    if (session === 'ended') {
      fireEvent(window, new Event('beacon:session-ended'));
    } else if (session === 'rotated') {
      document.cookie = 'beacon_csrf=synthetic-rotated; path=/';
    }
    await act(async () => {
      finishReauth(new Response(null, { status: 204 }));
      await reauth;
    });
    expect(deletionAttempts).toBe(
      ['ended', 'rotated'].includes(session) ? 1 : 2,
    );
    if (session === 'retry-fails') {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account',
      expect.objectContaining({
        method: 'DELETE',
        body: JSON.stringify({ confirmation: 'DELETE' }),
      }),
    );
    for (const [url, init] of fetchMock.mock.calls as [
      string,
      RequestInit?,
    ][]) {
      if (url === '/api/account' && init?.method === 'DELETE') {
        expect(new Headers(init.headers).get('x-csrf-token')).toBe(
          'synthetic-original',
        );
      }
    }
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/reauth',
      expect.objectContaining({ method: 'POST' }),
    );
  }
});
