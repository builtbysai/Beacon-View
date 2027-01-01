import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, request } from './api';
import {
  disableWebNotifications,
  NotificationSettings,
} from './NotificationSettings';
import {
  AutosaveIndicator,
  SettingsAutosaveProvider,
} from './SettingsAutosave';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  request: vi.fn(),
}));

afterEach(cleanup);

function renderNotificationSettings() {
  return render(
    <SettingsAutosaveProvider>
      <AutosaveIndicator />
      <NotificationSettings />
    </SettingsAutosaveProvider>,
  );
}

describe('NotificationSettings', () => {
  it('refreshes an expired snooze on browser focus without enabling alerts or sending a mutation', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      vi.mocked(request).mockResolvedValue({
        preferences: [
          {
            deviceId: 'camera-one',
            deviceName: 'Expiry camera',
            motionEnabled: false,
            offlineEnabled: true,
            quietHours: null,
            motionSnoozedUntil: new Date(start + 60_000).toISOString(),
          },
        ],
      });
      // Flush the async preference load and row mount before simulating focus;
      // finding rendered markup alone does not guarantee effects are installed.
      await act(async () => {
        renderNotificationSettings();
        await Promise.resolve();
      });
      expect(
        await screen.findByRole('button', {
          name: 'Resume motion alerts for Expiry camera',
        }),
      ).toBeVisible();
      clock.mockReturnValue(start + 60_000);
      fireEvent.focus(window);
      expect(
        screen.queryByRole('button', {
          name: 'Resume motion alerts for Expiry camera',
        }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole('switch', { name: 'Motion alerts for Expiry camera' }),
      ).not.toBeChecked();
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('snoozes and resumes motion without changing camera problem preferences or quiet hours', async () => {
    const base = {
      deviceId: 'camera-one',
      deviceName: 'Snooze camera',
      motionEnabled: true,
      offlineEnabled: true,
      quietHours: { start: '22:00', end: '07:00', timeZone: 'UTC' },
      motionSnoozedUntil: null as string | null,
    };
    const until = new Date(Date.now() + 15 * 60_000).toISOString();
    vi.mocked(request).mockImplementation((path, options) => {
      if (path === '/api/notification-preferences')
        return Promise.resolve({ preferences: [base] });
      const { minutes } = JSON.parse(options?.body as string) as {
        minutes: number;
      };
      return Promise.resolve({
        preference: {
          ...base,
          motionSnoozedUntil: minutes === 0 ? null : until,
        },
      });
    });
    renderNotificationSettings();
    fireEvent.change(
      await screen.findByRole('combobox', {
        name: 'Snooze motion alerts for Snooze camera',
      }),
      { target: { value: '15' } },
    );
    expect(await screen.findByText('Saved')).toBeVisible();
    expect(request).toHaveBeenLastCalledWith(
      '/api/notification-preferences/camera-one/motion-snooze',
      { method: 'PUT', body: JSON.stringify({ minutes: 15 }) },
    );
    expect(
      screen.getByRole('switch', { name: 'Motion alerts for Snooze camera' }),
    ).toBeChecked();
    expect(
      screen.getByRole('switch', {
        name: 'Camera problem alerts for Snooze camera',
      }),
    ).toBeChecked();
    expect(
      screen.getByLabelText('Quiet hours start for Snooze camera'),
    ).toHaveValue('22:00');
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Resume motion alerts for Snooze camera',
      }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenLastCalledWith(
        '/api/notification-preferences/camera-one/motion-snooze',
        { method: 'PUT', body: JSON.stringify({ minutes: 0 }) },
      ),
    );
    expect(
      screen.queryByRole('button', {
        name: 'Resume motion alerts for Snooze camera',
      }),
    ).not.toBeInTheDocument();
  });

  it('restores the confirmed state if snooze cannot be saved', async () => {
    vi.mocked(request)
      .mockResolvedValueOnce({
        preferences: [
          {
            deviceId: 'camera-one',
            deviceName: 'Failure camera',
            motionEnabled: true,
            offlineEnabled: true,
            quietHours: null,
          },
        ],
      })
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new ApiError('Subscription not found', 404));
    renderNotificationSettings();
    fireEvent.change(
      await screen.findByRole('combobox', {
        name: 'Snooze motion alerts for Failure camera',
      }),
      { target: { value: '30' } },
    );
    expect(await screen.findByText(/Couldn’t save/)).toBeVisible();
    expect(
      screen.queryByRole('button', {
        name: 'Resume motion alerts for Failure camera',
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'Motion alerts for Failure camera' }),
    ).toBeChecked();
  });

  beforeEach(() => {
    vi.mocked(request)
      .mockReset()
      .mockResolvedValue({
        preferences: [
          {
            deviceId: '8dc18bea-7a3b-48ad-b48a-48d00f975f54',
            deviceName: 'Hallway camera',
            motionEnabled: false,
            offlineEnabled: false,
            quietHours: null,
          },
        ],
      });
  });

  it('loads disabled-by-default preferences without prompting for permission', async () => {
    const permission = vi.fn();
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      value: { requestPermission: permission },
    });
    renderNotificationSettings();
    expect(await screen.findByText('Hallway camera')).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: 'Motion alerts for Hallway camera' }),
    ).not.toBeChecked();
    expect(
      screen.getByRole('switch', {
        name: 'Camera problem alerts for Hallway camera',
      }),
    ).not.toBeChecked();
    expect(permission).not.toHaveBeenCalled();
  });

  it('autosaves a preference change immediately, with no Save button', async () => {
    vi.mocked(request).mockImplementation((path) => {
      if (path === '/api/notification-preferences') {
        return Promise.resolve({
          preferences: [
            {
              deviceId: '8dc18bea-7a3b-48ad-b48a-48d00f975f54',
              deviceName: 'Hallway camera',
              motionEnabled: false,
              offlineEnabled: false,
              quietHours: null,
            },
          ],
        });
      }
      if (
        path ===
        '/api/notification-preferences/8dc18bea-7a3b-48ad-b48a-48d00f975f54'
      ) {
        return Promise.resolve({
          preference: {
            deviceId: '8dc18bea-7a3b-48ad-b48a-48d00f975f54',
            deviceName: 'Hallway camera',
            motionEnabled: true,
            offlineEnabled: false,
            quietHours: null,
          },
        });
      }
      return Promise.reject(new Error(`Unexpected request: ${String(path)}`));
    });
    renderNotificationSettings();
    const motion = await screen.findByRole('switch', {
      name: 'Motion alerts for Hallway camera',
    });
    expect(
      screen.queryByRole('button', { name: 'Save changes' }),
    ).not.toBeInTheDocument();

    fireEvent.click(motion);
    expect(motion).toBeChecked();
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        '/api/notification-preferences/8dc18bea-7a3b-48ad-b48a-48d00f975f54',
        expect.objectContaining({ method: 'PUT' }),
      ),
    );
    expect(await screen.findByText('Saved')).toBeVisible();
  });

  it('serializes edits to one camera and keeps the latest controls visible', async () => {
    const base = {
      deviceId: '8dc18bea-7a3b-48ad-b48a-48d00f975f54',
      deviceName: 'Hallway camera',
      motionEnabled: false,
      offlineEnabled: false,
      quietHours: null,
    };
    let finishFirst: ((value: { preference: typeof base }) => void) | undefined;
    const requests: string[] = [];
    vi.mocked(request).mockImplementation((path, options) => {
      if (path === '/api/notification-preferences')
        return Promise.resolve({ preferences: [base] });
      const body = options?.body as string;
      requests.push(body);
      if (requests.length === 1)
        return new Promise((resolve) => {
          finishFirst = resolve;
        });
      const updated = JSON.parse(body) as {
        motionEnabled: boolean;
        offlineEnabled: boolean;
        quietHours: null;
      };
      return Promise.resolve({ preference: { ...base, ...updated } });
    });
    renderNotificationSettings();
    const motion = await screen.findByRole('switch', {
      name: 'Motion alerts for Hallway camera',
    });
    const offline = screen.getByRole('switch', {
      name: 'Camera problem alerts for Hallway camera',
    });
    fireEvent.click(motion);
    fireEvent.click(offline);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(motion).toBeChecked();
    expect(offline).toBeChecked();
    finishFirst!({ preference: { ...base, motionEnabled: true } });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(JSON.parse(requests[1]!)).toMatchObject({
      motionEnabled: true,
      offlineEnabled: true,
    });
    expect(motion).toBeChecked();
    expect(offline).toBeChecked();
  });

  it('autosaves Quiet Hours and reloads the saved time zone and window', async () => {
    type QuietHours = { start: string; end: string; timeZone: string };
    let savedQuietHours: QuietHours | null = null;
    vi.mocked(request).mockImplementation((path, options) => {
      if (path === '/api/notification-preferences') {
        return Promise.resolve({
          preferences: [
            {
              deviceId: '8dc18bea-7a3b-48ad-b48a-48d00f975f54',
              deviceName: 'Hallway camera',
              motionEnabled: false,
              offlineEnabled: false,
              quietHours: savedQuietHours,
            },
          ],
        });
      }
      if (
        path.includes('/api/notification-preferences/') &&
        options?.method === 'PUT'
      ) {
        if (typeof options.body !== 'string') {
          throw new Error('Expected a serialized preference body');
        }
        const body = JSON.parse(options.body) as {
          quietHours: QuietHours | null;
        };
        savedQuietHours = body.quietHours;
        return Promise.resolve({
          preference: {
            deviceId: '8dc18bea-7a3b-48ad-b48a-48d00f975f54',
            deviceName: 'Hallway camera',
            motionEnabled: false,
            offlineEnabled: false,
            quietHours: savedQuietHours,
          },
        });
      }
      return Promise.reject(new Error(`Unexpected request: ${String(path)}`));
    });

    const first = renderNotificationSettings();
    fireEvent.click(
      await screen.findByRole('switch', {
        name: 'Quiet hours for Hallway camera',
      }),
    );
    await waitFor(() => expect(savedQuietHours).not.toBeNull());
    expect(await screen.findByText('Saved')).toBeVisible();
    expect(savedQuietHours).toMatchObject({ start: '22:00', end: '07:00' });

    first.unmount();
    renderNotificationSettings();
    expect(
      await screen.findByLabelText('Quiet hours start for Hallway camera'),
    ).toHaveValue('22:00');
    expect(
      screen.getByLabelText('Quiet hours end for Hallway camera'),
    ).toHaveValue('07:00');
    expect(
      screen.getByText(
        `Time zone: ${savedQuietHours!.timeZone.replace(/_/g, ' ')}`,
      ),
    ).toBeVisible();
  });

  it('shows a retryable error instead of an empty-camera message when preferences fail to load', async () => {
    vi.mocked(request)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ preferences: [] });
    renderNotificationSettings();
    expect(
      await screen.findByText('Notification settings could not be loaded.', {
        exact: false,
      }),
    ).toBeVisible();
    expect(screen.queryByText(/Pair a camera/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(/Pair a camera/)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not offer a dead browser notification action when Web Push is unavailable', async () => {
    render(
      <SettingsAutosaveProvider>
        <NotificationSettings webPushAvailable={false} />
      </SettingsAutosaveProvider>,
    );
    expect(
      await screen.findByRole('button', { name: 'Unavailable' }),
    ).toBeDisabled();
    expect(
      screen.getByText('Unavailable', { selector: '.pill' }),
    ).toBeVisible();
  });

  it('asks an older desktop app (no alert support) to update', async () => {
    window.beaconDesktop = { setCaptureActive: vi.fn(), version: 1 };
    try {
      renderNotificationSettings();
      expect(
        await screen.findByRole('button', { name: 'Unavailable' }),
      ).toBeDisabled();
      expect(
        screen.getByText(/Update the Beacon desktop app to receive alerts/),
      ).toBeVisible();
    } finally {
      delete window.beaconDesktop;
    }
  });

  it('reports a rejected phone disable without requesting enrollment', async () => {
    const bridge: NonNullable<Window['BeaconAndroid']> = {
      postMessage(message) {
        const { id, type } = JSON.parse(message) as {
          id: string;
          type: string;
        };
        bridge.onmessage?.({
          data: { id, ok: type === 'hello', data: { push: { enabled: true } } },
        });
      },
    };
    window.BeaconAndroid = bridge;
    try {
      renderNotificationSettings();
      fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
      expect(await screen.findByRole('alert')).toBeVisible();
      expect(screen.getByRole('button', { name: /retry/i })).toBeEnabled();
      expect(request).toHaveBeenCalledWith('/api/notification-preferences');
    } finally {
      delete window.BeaconAndroid;
    }
  });

  it('rechecks an unknown channel state without implicitly disabling alerts', async () => {
    const key = 'beacon.notification.subscription.v1';
    localStorage.setItem(key, 'web-id');
    const unsubscribe = vi.fn();
    const getSubscription = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporary status failure'))
      .mockResolvedValue({ unsubscribe });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: () =>
          Promise.resolve({ pushManager: { getSubscription } }),
      },
    });
    vi.mocked(request).mockResolvedValue({ preferences: [] });
    try {
      renderNotificationSettings();
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /status could not be checked/i,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(
        await screen.findByRole('button', { name: 'Turn off' }),
      ).toBeEnabled();
      expect(unsubscribe).not.toHaveBeenCalled();
      expect(
        vi.mocked(request).mock.calls.every(([, options]) => !options),
      ).toBe(true);
      expect(localStorage.getItem(key)).toBe('web-id');
    } finally {
      Reflect.deleteProperty(navigator, 'serviceWorker');
      localStorage.removeItem(key);
    }
  });

  it('retains the browser ID on ambiguous sign-out cleanup', async () => {
    const key = 'beacon.notification.subscription.v1';
    localStorage.setItem(key, 'web-id');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { getRegistration: () => Promise.resolve(undefined) },
    });
    vi.mocked(request).mockRejectedValueOnce(new ApiError('Missing', 404));
    try {
      await expect(disableWebNotifications()).rejects.toMatchObject({
        status: 404,
      });
      expect(localStorage.getItem(key)).toBe('web-id');
    } finally {
      Reflect.deleteProperty(navigator, 'serviceWorker');
      localStorage.clear();
    }
  });

  it('keeps browser cleanup retryable across an uncertain unsubscribe and failed DELETE', async () => {
    const key = 'beacon.notification.subscription.v1';
    localStorage.setItem(key, 'web-id');
    const unsubscribe = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const getSubscription = vi.fn().mockResolvedValue({ unsubscribe });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: () =>
          Promise.resolve({ pushManager: { getSubscription } }),
      },
    });
    const remove = vi
      .fn<(path: string) => Promise<undefined>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new ApiError('Subscription not found', 404))
      .mockResolvedValue(undefined);
    vi.mocked(request).mockImplementation((path, options) => {
      if (options?.method === 'DELETE') return remove(path);
      return Promise.resolve({ preferences: [] });
    });
    try {
      const view = renderNotificationSettings();
      fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /couldn’t confirm/i,
      );
      expect(localStorage.getItem(key)).toBe('web-id');
      fireEvent.click(screen.getByRole('button', { name: /retry/i }));
      expect(await screen.findByText(/off in this browser/i)).toBeVisible();
      expect(localStorage.getItem(key)).toBe('web-id');
      view.unmount();
      getSubscription.mockResolvedValue(null);
      renderNotificationSettings();
      fireEvent.click(await screen.findByRole('button', { name: /retry/i }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        /off in this browser/i,
      );
      expect(localStorage.getItem(key)).toBe('web-id');
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await screen.findByRole('button', { name: 'Turn on' });
      expect(remove.mock.calls).toEqual([
        ['/api/notification-subscriptions/web-id'],
        ['/api/notification-subscriptions/web-id'],
        ['/api/notification-subscriptions/web-id'],
      ]);
      expect(localStorage.getItem(key)).toBeNull();
      expect(request).not.toHaveBeenCalledWith(
        '/api/notification-subscriptions',
        expect.anything(),
      );
    } finally {
      Reflect.deleteProperty(navigator, 'serviceWorker');
      localStorage.clear();
    }
  });

  it('rechecks a replacement without deleting it after a stale desktop receipt', async () => {
    const key = 'beacon.notification.desktop-subscription.v1';
    window.beaconDesktop = {
      setCaptureActive: vi.fn(),
      showAlert: vi.fn(),
      version: 1,
    };
    localStorage.setItem(key, 'original');
    const remove = vi.fn(() => {
      localStorage.setItem(key, 'replacement');
      return Promise.resolve(undefined);
    });
    vi.mocked(request).mockImplementation((_, options) =>
      options?.method === 'DELETE'
        ? remove()
        : Promise.resolve({ preferences: [] }),
    );
    try {
      renderNotificationSettings();
      fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/status/i);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await screen.findByRole('button', { name: 'Turn off' });
      expect(localStorage.getItem(key)).toBe('replacement');
      expect(remove.mock.calls).toEqual([[]]);
    } finally {
      delete window.beaconDesktop;
      localStorage.clear();
    }
  });

  it('turns desktop alerts on and off through the desktop channel', async () => {
    const key = 'beacon.notification.desktop-subscription.v1';
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ preferences: [] }))
      .mockResolvedValueOnce(Response.json({ id: 'desktop-subscription-1' }))
      .mockRejectedValueOnce(new Error('lost response'))
      .mockResolvedValueOnce(Response.json({ preferences: [] }))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockResolvedValueOnce(Response.json({}, { status: 404 }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const api = await vi.importActual<typeof import('./api')>('./api');
    vi.mocked(request).mockImplementation(api.request);
    window.beaconDesktop = {
      setCaptureActive: vi.fn(),
      showAlert: vi.fn(),
      version: 1,
    };
    try {
      const view = renderNotificationSettings();
      expect(await screen.findByText('Desktop alerts')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
      expect(
        await screen.findByRole('button', { name: 'Turn off' }),
      ).toBeVisible();
      const subscribe = vi
        .mocked(request)
        .mock.calls.find(
          ([path]) => path === '/api/notification-subscriptions',
        );
      expect(JSON.parse(subscribe?.[1]?.body as string)).toMatchObject({
        channel: 'desktop',
        deviceLabel: 'Beacon desktop app',
      });
      expect(
        localStorage.getItem('beacon.notification.desktop-subscription.v1'),
      ).toBe('desktop-subscription-1');

      fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
      await screen.findByRole('alert');
      expect(
        localStorage.getItem('beacon.notification.desktop-subscription.v1'),
      ).toBe('desktop-subscription-1');
      view.unmount();
      renderNotificationSettings();
      for (const status of [
        'reload',
        'wrong session',
        'still missing',
        'unexpected JSON',
      ]) {
        expect(await screen.findByRole('alert'), status).toHaveTextContent(
          /may still arrive/i,
        );
        expect(localStorage.getItem(key)).toBe('desktop-subscription-1');
        expect(screen.queryByText('Off')).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /retry/i }));
      }
      await screen.findByRole('button', { name: 'Turn on' });
      expect(fetch).toHaveBeenLastCalledWith(
        '/api/notification-subscriptions/desktop-subscription-1',
        expect.objectContaining({
          method: 'DELETE',
          credentials: 'same-origin',
          redirect: 'error',
        }),
      );
      expect(
        localStorage.getItem('beacon.notification.desktop-subscription.v1'),
      ).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      delete window.beaconDesktop;
      localStorage.clear();
    }
  });
});
