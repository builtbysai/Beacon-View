function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function known(value: unknown, allowed: readonly string[]): string {
  return typeof value === 'string' && allowed.includes(value)
    ? value
    : 'unknown';
}

export function heartbeatSummary(value: unknown, at: Date): string {
  if (value === null) return 'No heartbeat';
  if (typeof value !== 'string') return 'Heartbeat time unknown';
  const time = Date.parse(value);
  const age = at.getTime() - time;
  if (
    !Number.isFinite(age) ||
    age < -5_000 ||
    new Date(time).toISOString().replace('.000Z', 'Z') !==
      value.replace('.000Z', 'Z')
  )
    return 'Heartbeat time unknown';
  return age <= 90_000 ? 'Recent heartbeat' : 'Stale heartbeat';
}

// Only this projection may reach the page or report.
export function interpretDiagnostics(input: unknown, at: Date) {
  const source = record(input);
  const flags = source.unavailable;
  const unavailable: string[] = [];
  function rows(section: 'devices' | 'cameras') {
    const entries: unknown = source[section];
    if (
      !Array.isArray(entries) ||
      (flags !== undefined &&
        (!Array.isArray(flags) || flags.includes(section)))
    ) {
      unavailable.push(section);
      return [];
    }
    return entries.map(record);
  }
  const devices = rows('devices').map((device, index) => ({
    device: index + 1,
    platform: known(device.platform, ['android', 'browser']),
    connection: known(device.connectionState, [
      'online',
      'offline',
      'disabled',
      'revoked',
    ]),
    heartbeat: heartbeatSummary(device.lastHeartbeatAt, at),
  }));
  const cameras = rows('cameras').map((camera, index) => {
    const count = camera.viewerCount;
    return {
      camera: index + 1,
      availability: known(camera.availability, ['online', 'offline']),
      facing: known(camera.facing, ['front', 'rear', 'external']),
      capture: known(camera.captureState, ['idle', 'streaming']),
      viewers:
        typeof count === 'number' &&
        Number.isInteger(count) &&
        count >= 0 &&
        count <= 10_000
          ? count
          : null,
    };
  });
  return {
    reportVersion: 1,
    checkedAt: at.toISOString(),
    scope:
      'Connection snapshot only. Streaming reflects viewer count and does not confirm video frames, audio or notification delivery.',
    unavailable,
    devices,
    cameras,
  };
}

export function connectionGuidance(state: string, heartbeat: string): string {
  if (state === 'online' && heartbeat !== 'Recent heartbeat')
    return 'Current connectivity is unknown. Reopen Beacon on the device and refresh.';
  if (state === 'online')
    return 'The device checked in recently. Open live view to test video and audio.';
  if (state === 'offline')
    return 'Check the camera device’s internet connection and reopen Beacon. On Android, check that camera mode is running.';
  if (state === 'disabled')
    return 'This device is paused. Review its camera settings before enabling it.';
  if (state === 'revoked')
    return 'Device access was removed. Pair it again only if you want to restore access.';
  return 'Refresh to check this device again.';
}
