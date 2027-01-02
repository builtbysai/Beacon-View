import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MotionSettingsPanel } from './MotionSettingsPanel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.cookie = 'beacon_csrf=; Max-Age=0; path=/';
});

const rear = {
  cameraId: 'rear-camera',
  enabled: true,
  recordOnMotion: false,
  sensitivity: 'medium' as const,
  cooldownSeconds: 30 as const,
  quietHours: null,
};
const front = {
  cameraId: 'front-camera',
  enabled: true,
  recordOnMotion: false,
  sensitivity: 'low' as const,
  cooldownSeconds: 60 as const,
  quietHours: null,
};
const cameras = [
  { id: rear.cameraId, name: 'Rear camera' },
  { id: front.cameraId, name: 'Front camera' },
];
const response = (body: unknown, ok = true) => ({
  ok,
  status: ok ? 200 : 500,
  json: () => Promise.resolve(body),
});

function motionToggle() {
  return screen.getAllByRole('checkbox')[0]!;
}

function recordToggle() {
  return screen.getAllByRole('checkbox')[1]!;
}

describe('MotionSettingsPanel', () => {
  it('loads inline, chooses a camera, and saves an explicit per-camera change', async () => {
    document.cookie = 'beacon_csrf=test-csrf; path=/';
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(response({ cameras: [rear, front] }))
      .mockResolvedValueOnce(
        response({
          settings: {
            ...front,
            enabled: true,
            sensitivity: 'high',
            cooldownSeconds: 120,
          },
        }),
      );
    vi.stubGlobal('fetch', fetch);
    render(<MotionSettingsPanel deviceId="phone-1" cameras={cameras} />);

    await screen.findByRole('form', { name: 'Camera motion settings' });
    expect(fetch.mock.calls[0]![0]).toBe(
      '/api/devices/phone-1/motion-settings',
    );
    fireEvent.click(recordToggle());
    expect(screen.getByText(/Rear camera.*unsaved/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Motion settings camera'), {
      target: { value: front.cameraId },
    });
    expect(recordToggle()).not.toBeChecked();
    fireEvent.change(screen.getByLabelText('Sensitivity'), {
      target: { value: 'high' },
    });
    fireEvent.change(screen.getByLabelText('Time between events'), {
      target: { value: '120' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save motion settings' }),
    );

    await screen.findByText(
      'Saved. Your phone applies the settings on its next connection check.',
    );
    fireEvent.change(screen.getByLabelText('Motion settings camera'), {
      target: { value: rear.cameraId },
    });
    expect(recordToggle()).toBeChecked();
    expect(screen.getByText('Unsaved changes for Rear camera')).toBeVisible();
    fireEvent.click(recordToggle());
    expect(screen.queryByText(/unsaved/i)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]![0]).toBe(
      '/api/cameras/front-camera/motion-settings',
    );
    expect(fetch.mock.calls[1]![1]).toMatchObject({
      method: 'PUT',
      body: JSON.stringify({
        enabled: true,
        recordOnMotion: false,
        sensitivity: 'high',
        cooldownSeconds: 120,
        quietHours: null,
      }),
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': 'test-csrf',
      },
    });
  });

  it('lets the owner turn on recording for motion events on a camera', async () => {
    document.cookie = 'beacon_csrf=test-csrf; path=/';
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(response({ cameras: [rear] }))
      .mockResolvedValueOnce(
        response({ settings: { ...rear, recordOnMotion: true } }),
      );
    vi.stubGlobal('fetch', fetch);
    render(<MotionSettingsPanel deviceId="phone-1" cameras={cameras} />);
    await screen.findByRole('form', { name: 'Camera motion settings' });

    expect(recordToggle()).not.toBeChecked();
    fireEvent.click(recordToggle());
    fireEvent.click(
      screen.getByRole('button', { name: 'Save motion settings' }),
    );

    await screen.findByText(
      'Saved. Your phone applies the settings on its next connection check.',
    );
    expect(fetch.mock.calls[1]![1]).toMatchObject({
      body: JSON.stringify({
        enabled: true,
        recordOnMotion: true,
        sensitivity: 'medium',
        cooldownSeconds: 30,
        quietHours: null,
      }),
    });
  });

  it('disables recording-on-motion along with the rest while detection is off', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        response({ cameras: [{ ...rear, enabled: false }] }),
      );
    vi.stubGlobal('fetch', fetch);
    render(<MotionSettingsPanel deviceId="phone-1" cameras={cameras} />);
    await screen.findByRole('form', { name: 'Camera motion settings' });
    expect(recordToggle()).toBeDisabled();
  });

  it('keeps edits after a failed save and lets the owner retry', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(response({ cameras: [rear] }))
      .mockResolvedValueOnce(response({ error: 'offline' }, false))
      .mockResolvedValueOnce(
        response({ settings: { ...rear, sensitivity: 'high' } }),
      );
    vi.stubGlobal('fetch', fetch);
    render(<MotionSettingsPanel deviceId="phone-1" cameras={cameras} />);
    await screen.findByRole('form', { name: 'Camera motion settings' });
    fireEvent.change(screen.getByLabelText('Sensitivity'), {
      target: { value: 'high' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save motion settings' }),
    );
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Sensitivity')).toHaveValue('high');
    fireEvent.click(
      screen.getByRole('button', { name: 'Save motion settings' }),
    );
    await screen.findByText(
      'Saved. Your phone applies the settings on its next connection check.',
    );
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('offers a retry when the settings list cannot be loaded', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response({ cameras: [rear] }));
    vi.stubGlobal('fetch', fetch);
    render(<MotionSettingsPanel deviceId="phone-1" cameras={cameras} />);
    await screen.findByRole('alert');
    fireEvent.click(
      screen.getByRole('button', { name: 'Retry motion settings' }),
    );
    await screen.findByRole('form', { name: 'Camera motion settings' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('disables sensitivity and cooldown while detection is off and ignores a stale device response', async () => {
    let resolveFirst!: (value: ReturnType<typeof response>) => void;
    const fetch = vi
      .fn()
      .mockReturnValueOnce(
        new Promise<ReturnType<typeof response>>((resolve) => {
          resolveFirst = resolve;
        }),
      )
      .mockResolvedValueOnce(
        response({ cameras: [{ ...rear, enabled: false }, front] }),
      );
    vi.stubGlobal('fetch', fetch);
    const view = render(
      <MotionSettingsPanel deviceId="old-phone" cameras={cameras} />,
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    view.rerender(
      <MotionSettingsPanel deviceId="new-phone" cameras={cameras} />,
    );
    await screen.findByRole('form', { name: 'Camera motion settings' });
    expect(screen.getByLabelText('Sensitivity')).toBeDisabled();
    expect(screen.getByLabelText('Time between events')).toBeDisabled();
    resolveFirst(response({ cameras: [front] }));
    await waitFor(() =>
      expect(screen.getByLabelText('Motion settings camera')).toHaveValue(
        rear.cameraId,
      ),
    );
    const firstRequest = fetch.mock.calls[0]![1] as RequestInit;
    expect(firstRequest.signal?.aborted).toBe(true);
  });

  it.each([
    ['not_connected', /Google Drive is not connected/],
    ['expired', /needs to be reconnected/],
    ['unavailable', /not available on this Beacon server/],
  ] as const)(
    'warns that no clips will be saved when record on motion is on and Drive is %s (V63)',
    async (driveState, message) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            response({ cameras: [{ ...rear, recordOnMotion: true }] }),
          ),
      );
      render(
        <MotionSettingsPanel
          cameras={[cameras[0]!]}
          deviceId="device"
          driveState={driveState}
        />,
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      if (driveState === 'unavailable') {
        expect(screen.queryByRole('link')).toBeNull();
        return;
      }
      expect(
        screen.getByRole('link', { name: 'Open Google Drive settings' }),
      ).toHaveAttribute('href', '/settings?section=storage');
    },
  );

  it('says nothing about Drive when it is ready, or when record on motion is off', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          response({ cameras: [{ ...rear, recordOnMotion: true }] }),
        ),
    );
    const ready = render(
      <MotionSettingsPanel
        cameras={[cameras[0]!]}
        deviceId="device"
        driveState="ready"
      />,
    );
    await screen.findByText('Record on motion');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(recordToggle()).toHaveAccessibleDescription(/support is unverified/);
    ready.unmount();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(response({ cameras: [rear] })),
    );
    render(
      <MotionSettingsPanel
        cameras={[cameras[0]!]}
        deviceId="device"
        driveState="not_connected"
      />,
    );
    await screen.findByText('Record on motion');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('distinguishes an unsaved recording request from a saved preference even when ready', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(response({ cameras: [rear] }))
      .mockResolvedValueOnce(
        response({ settings: { ...rear, recordOnMotion: true } }),
      );
    vi.stubGlobal('fetch', fetch);
    render(
      <MotionSettingsPanel
        cameras={[{ ...cameras[0]!, capabilities: { clipRecording: true } }]}
        deviceId="device"
        driveState="ready"
      />,
    );
    await screen.findByText('Record on motion');
    fireEvent.click(recordToggle());
    expect(recordToggle()).toHaveAccessibleDescription(/Save to request clips/);
    fireEvent.click(
      screen.getByRole('button', { name: 'Save motion settings' }),
    );
    await screen.findByText(
      'Saved. Your phone applies the settings on its next connection check.',
    );
    expect(recordToggle()).toHaveAccessibleDescription(
      /Clips requested.*unconfirmed/,
    );
  });
  it('says so when the phone cannot record clips at all (V72)', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          response({ cameras: [{ ...rear, recordOnMotion: true }] }),
        ),
    );
    render(
      <MotionSettingsPanel
        cameras={[{ ...cameras[0]!, capabilities: { clipRecording: false } }]}
        deviceId="device"
        driveState="expired"
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /record clips while streaming/,
    );
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(motionToggle());
    expect(recordToggle()).toBeChecked();
    expect(recordToggle()).toHaveAccessibleDescription(/detection is off/);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
