import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { request } from './api';
import { NotificationSettings } from './NotificationSettings';
import {
  AutosaveIndicator,
  SettingsAutosaveProvider,
} from './SettingsAutosave';

vi.mock('./api', () => ({ request: vi.fn() }));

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
  it('uses saved overnight hours through repeated local minutes and invalid edits', async () => {
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-11-01T05:00Z'));
    try {
      vi.mocked(request).mockResolvedValueOnce({
        preferences: [
          {
            deviceId: 'hall',
            deviceName: 'Hall',
            motionEnabled: false,
            offlineEnabled: true,
            quietHours: {
              start: '22:00',
              end: '01:30',
              timeZone: 'America/New_York',
            },
          },
        ],
      });
      renderNotificationSettings();
      const start = await screen.findByLabelText('Quiet hours start for Hall');
      fireEvent.change(start, { target: { value: '01:30' } });
      expect(screen.getByRole('alert')).toBeVisible();
      for (const [time, status] of [
        ['05:00', 'Quiet now'],
        ['05:30', 'Outside quiet hours'],
        ['06:00', 'Quiet now'],
        ['06:30', 'Outside quiet hours'],
        ['02:00', 'Quiet now'],
      ] as const) {
        clock.mockReturnValue(Date.parse(`2026-11-01T${time}Z`));
        fireEvent.focus(window);
        expect(
          screen.getByText(/Motion alerts off. Saved: 22:00/),
        ).toHaveTextContent(status);
      }
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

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
    const now = Date.now();
    vi.mocked(request).mockImplementation((path, options) => {
      if (path === '/api/notification-preferences')
        return Promise.resolve({ preferences: [base] });
      const { minutes } = JSON.parse(options?.body as string) as {
        minutes: number;
      };
      return Promise.resolve({
        preference: {
          ...base,
          motionSnoozedUntil:
            minutes === 0
              ? null
              : new Date(now + minutes * 60_000).toISOString(),
        },
      });
    });
    renderNotificationSettings();
    fireEvent.change(
      await screen.findByRole('combobox', {
        name: 'Snooze motion alerts for Snooze camera',
      }),
      { target: { value: '60' } },
    );
    expect(await screen.findByText('Saved')).toBeVisible();
    expect(request).toHaveBeenLastCalledWith(
      '/api/notification-preferences/camera-one/motion-snooze',
      { method: 'PUT', body: JSON.stringify({ minutes: 60 }) },
    );
    const reset = screen.getByRole('option', { name: /15 min.*from now/i });
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: (reset as HTMLOptionElement).value },
    });
    const deadline = new Date(now + 15 * 60_000).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    });
    await waitFor(() =>
      expect(screen.getByText(/Snoozed until/)).toHaveTextContent(deadline),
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
      .mockRejectedValueOnce(new Error('offline'));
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
      quietHours: { start: '22:00', end: '07:00', timeZone: 'UTC' },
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
        quietHours: typeof base.quietHours;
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
    fireEvent.change(
      screen.getByLabelText('Quiet hours start for Hallway camera'),
      { target: { value: '21:00' } },
    );
    fireEvent.click(offline);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(screen.getByText(/Saved: 22:00/)).toBeVisible();
    expect(offline).toBeChecked();
    finishFirst!({
      preference: {
        ...base,
        quietHours: { ...base.quietHours, start: '21:00' },
      },
    });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(JSON.parse(requests[1]!)).toMatchObject({
      motionEnabled: false,
      offlineEnabled: true,
    });
    expect(await screen.findByText(/Saved: 21:00/)).toBeVisible();
    expect(motion).not.toBeChecked();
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

    const start = screen.getByLabelText('Quiet hours start for Hallway camera');
    vi.mocked(request).mockClear();
    fireEvent.change(start, { target: { value: '07:00' } });
    await act(async () => {});
    expect(request).not.toHaveBeenCalled();
    expect(start).toHaveValue('07:00');
    expect(screen.getByRole('alert')).toHaveTextContent(/different/i);
    expect(start).toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(start, { target: { value: '' } });
    await act(async () => {});
    expect(request).not.toHaveBeenCalled();
    expect(start).toHaveValue('');
    expect(screen.getByRole('alert')).toHaveTextContent(/enter both times/i);
    fireEvent.change(start, { target: { value: '23:30' } });
    await waitFor(() => expect(savedQuietHours?.start).toBe('23:30'));
    expect(screen.queryByRole('alert')).toBeNull();

    first.unmount();
    renderNotificationSettings();
    expect(
      await screen.findByLabelText('Quiet hours start for Hallway camera'),
    ).toHaveValue('23:30');
    expect(
      screen.getByLabelText('Quiet hours end for Hallway camera'),
    ).toHaveValue('07:00');
    expect(
      screen.getByText((value) =>
        value.includes(
          `Saved: 23:30–07:00 overnight · ${savedQuietHours!.timeZone.replace(/_/g, ' ')}`,
        ),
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

  it('turns desktop alerts on and off through the desktop channel', async () => {
    window.beaconDesktop = {
      setCaptureActive: vi.fn(),
      showAlert: vi.fn(),
      version: 1,
    };
    vi.mocked(request).mockImplementation((path, options) => {
      if (path === '/api/notification-preferences')
        return Promise.resolve({ preferences: [] });
      if (path === '/api/notification-subscriptions')
        return Promise.resolve({ id: 'desktop-subscription-1' });
      expect(options?.method).toBe('DELETE');
      return Promise.resolve(undefined);
    });
    try {
      renderNotificationSettings();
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
      expect(
        await screen.findByRole('button', { name: 'Turn on' }),
      ).toBeVisible();
      expect(request).toHaveBeenCalledWith(
        '/api/notification-subscriptions/desktop-subscription-1',
        { method: 'DELETE' },
      );
      expect(
        localStorage.getItem('beacon.notification.desktop-subscription.v1'),
      ).toBeNull();
    } finally {
      delete window.beaconDesktop;
      localStorage.clear();
    }
  });
});
