import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { CameraSettings } from './CameraSettings';
import type { Camera, Device } from './domain';

afterEach(cleanup);

it('shows source metadata without offering controls the viewer cannot use', () => {
  const device: Device = {
    id: 'device-1',
    name: 'Pixel',
    platform: 'android',
    deviceType: 'phone',
    online: true,
    lastSeenAt: new Date().toISOString(),
    revoked: false,
    enabled: true,
    privacyMode: false,
    canRemove: false,
  };
  const cameras: Camera[] = ['rear', 'front'].map((facing) => ({
    id: facing,
    deviceId: device.id,
    deviceName: device.name,
    name: `${facing} camera`,
    online: true,
    platform: 'android',
    facing,
    enabled: true,
    streaming: false,
    viewerCount: 0,
    lastSeenAt: device.lastSeenAt,
    credentialRevoked: false,
    canFlip: false,
    canPause: false,
    capabilities: facing === 'rear' ? { zoom: true } : {},
  }));
  const { container } = render(
    <CameraSettings
      cameras={cameras}
      device={device}
      error="The camera could not be updated."
      canManageSettings={false}
      onBack={vi.fn()}
      onLive={vi.fn()}
      onDelete={vi.fn()}
      onPrivacy={vi.fn()}
      onRename={vi.fn()}
      onCameraRename={vi.fn()}
      onCameraDelete={vi.fn()}
      onSwitchSource={vi.fn()}
    />,
  );

  expect(screen.getByText('Rear source')).toBeVisible();
  expect(screen.getByText('Zoom')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'The camera could not be updated.',
  );
  expect(screen.queryByRole('switch', { name: 'Device privacy' })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Motion' })).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Rename this camera' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: /Switch camera/ })).toBeNull();
  expect(screen.getAllByText('Online')).toHaveLength(1);
  expect(container.querySelector('.video-frame')).toBeNull();
});

it.each([
  [{ revoked: true }, 'Pair this device again', /fresh one-time setup link/],
  [
    { revoked: true, privacyMode: true },
    'Pair this device again',
    /fresh one-time setup link/,
  ],
  [
    { privacyMode: true },
    'Privacy mode is blocking live view',
    /Use the privacy control/,
  ],
  [
    { online: false },
    'Bring this device back online',
    /Connect the phone to power/,
  ],
] as const)(
  'shows the first recovery action immediately for %o',
  (state, title, step) => {
    const device: Device = {
      id: 'device-1',
      name: 'Pixel',
      platform: 'android',
      deviceType: 'phone',
      online: true,
      lastSeenAt: new Date().toISOString(),
      revoked: false,
      enabled: true,
      privacyMode: false,
      canRemove: false,
      ...state,
    };
    render(
      <CameraSettings
        cameras={[]}
        device={device}
        error=""
        canManageSettings={true}
        onReconnect={vi.fn()}
        onBack={vi.fn()}
        onLive={vi.fn()}
        onDelete={vi.fn()}
        onPrivacy={vi.fn()}
        onRename={vi.fn()}
        onCameraRename={vi.fn()}
        onCameraDelete={vi.fn()}
        onSwitchSource={vi.fn()}
      />,
    );
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.getByText(step)).toBeVisible();
    expect(document.querySelector('details')).toBeNull();
    if (device.revoked)
      expect(screen.getByText('Access revoked')).toBeVisible();
    if (device.privacyMode && !device.revoked)
      expect(screen.queryByText('Reconnect')).toBeNull();
  },
);

it('ages last seen independently and expires confirmed low battery in open settings', async () => {
  vi.useFakeTimers();
  try {
    const now = Date.now();
    const settings = (changes: Partial<Device>) => (
      <CameraSettings
        cameras={[]}
        device={{
          id: 'phone',
          name: 'Pixel',
          platform: 'android',
          deviceType: 'phone',
          online: true,
          enabled: true,
          revoked: false,
          lastSeenAt: null,
          batteryPercent: 15,
          batteryCharging: false,
          healthReportedAt: new Date(now).toISOString(),
          ...changes,
        }}
        canManageSettings={false}
        onBack={vi.fn()}
        onLive={vi.fn()}
        onDelete={vi.fn()}
        onPrivacy={vi.fn()}
        onRename={vi.fn()}
        onCameraRename={vi.fn()}
        onCameraDelete={vi.fn()}
        onSwitchSource={vi.fn()}
      />
    );
    const { rerender } = render(
      settings({
        online: false,
        lastSeenAt: new Date(now).toISOString(),
        healthReportedAt: null,
      }),
    );
    expect(screen.getByText('Just now')).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByText('1 min ago')).toBeVisible();
    expect(screen.getByText('Offline')).toBeVisible();

    rerender(settings({ batteryCharging: null }));
    expect(screen.queryByText('Low battery')).toBeNull();
    expect(screen.getByText('15% · charging unknown')).toBeVisible();
    for (const batteryPercent of [-1, 10.5, 101]) {
      rerender(settings({ batteryPercent }));
      expect(screen.queryByText('Low battery')).toBeNull();
      expect(screen.queryByText(/%/)).toBeNull();
    }
    rerender(settings({}));
    expect(screen.getByText('Low battery')).toBeVisible();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9 * 60_000);
    });
    expect(screen.queryByText('Low battery')).toBeNull();
    expect(screen.getByText('10 min ago')).toBeVisible();
    expect(screen.getByText('Out of date')).toBeVisible();
    for (const changes of [
      { healthReportedAt: null },
      { healthReportedAt: 'invalid' },
      { healthReportedAt: new Date(now + 700_000).toISOString() },
      { privacyMode: true },
      { online: false },
    ]) {
      rerender(
        settings({
          healthReportedAt: new Date(Date.now()).toISOString(),
          ...changes,
        }),
      );
      expect(screen.queryByText('Low battery')).toBeNull();
      if ('healthReportedAt' in changes)
        expect(screen.queryByText(/15%/)).toBeNull();
      if ('healthReportedAt' in changes)
        expect(screen.queryByText('Just now')).toBeNull();
    }
  } finally {
    vi.useRealTimers();
  }
});

it('shows fresh thermal health only for a manager, without treating unknown heat as safe', () => {
  const now = Date.now();
  const settings = (changes: Partial<Device>, manager = true) => (
    <CameraSettings
      cameras={[]}
      device={{
        id: 'heat-phone',
        name: 'Pixel',
        platform: 'android',
        deviceType: 'phone',
        online: true,
        enabled: true,
        revoked: false,
        lastSeenAt: null,
        batteryPercent: null,
        thermalStatus: 'severe',
        healthReportedAt: new Date(now).toISOString(),
        ...changes,
      }}
      canManageSettings={manager}
      onBack={vi.fn()}
      onLive={vi.fn()}
      onDelete={vi.fn()}
      onPrivacy={vi.fn()}
      onRename={vi.fn()}
      onCameraRename={vi.fn()}
      onCameraDelete={vi.fn()}
      onSwitchSource={vi.fn()}
    />
  );
  const { rerender } = render(settings({}));
  expect(screen.getByText('High')).toBeVisible();
  expect(screen.getByText('Device overheating')).toBeVisible();
  rerender(settings({}, false));
  expect(screen.queryByText('Heat')).toBeNull();
  expect(screen.queryByText('Device overheating')).toBeNull();
  rerender(settings({ thermalStatus: null }));
  expect(screen.queryByText('Device overheating')).toBeNull();
  expect(screen.queryByText('Normal')).toBeNull();
  rerender(
    settings({ healthReportedAt: new Date(now - 600_001).toISOString() }),
  );
  expect(screen.queryByText('High')).toBeNull();
  expect(screen.queryByText('Device overheating')).toBeNull();
  rerender(settings({ thermalStatus: 'none' }));
  expect(screen.getByText('Normal')).toBeVisible();
});
