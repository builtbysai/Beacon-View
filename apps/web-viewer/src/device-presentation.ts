import type { Device } from './domain';

export function deviceHealth(device: Device, now: number) {
  const { healthReportedAt, batteryPercent, batteryCharging, thermalStatus } =
    device;
  const reported = healthReportedAt ? Date.parse(healthReportedAt) : NaN;
  const valid = Number.isFinite(reported) && reported <= now;
  const updated = valid
    ? relativeLastSeen(healthReportedAt ?? null, now)
    : 'Not reported';
  const stale = valid && now - reported >= 10 * 60_000;

  const heatLabel = (value: string | null | undefined) => {
    switch (value) {
      case 'none':
        return 'Normal';
      case 'light':
        return 'Light';
      case 'moderate':
        return 'Moderate';
      case 'severe':
        return 'High';
      case 'critical':
        return 'Critical';
      case 'emergency':
        return 'Emergency';
      case 'shutdown':
        return 'Shutdown';
      default:
        return 'Not reported';
    }
  };
  const heat = stale
    ? 'Out of date'
    : valid
      ? heatLabel(thermalStatus)
      : 'Not reported';
  const hot =
    valid &&
    !stale &&
    ['severe', 'critical', 'emergency', 'shutdown'].includes(
      thermalStatus ?? '',
    );
  if (device.platform !== 'android') {
    return {
      power: 'Not applicable',
      updated,
      low: false,
      heat: 'Not applicable',
      hot: false,
    };
  }
  if (
    !valid ||
    stale ||
    typeof batteryPercent !== 'number' ||
    !Number.isInteger(batteryPercent) ||
    batteryPercent < 0 ||
    batteryPercent > 100
  ) {
    return {
      power: stale ? 'Out of date' : 'Not reported',
      updated,
      low: false,
      heat,
      hot,
    };
  }
  const charging =
    batteryCharging === true
      ? 'charging'
      : batteryCharging === false
        ? 'not charging'
        : 'charging unknown';
  return {
    power: `${batteryPercent}% \u00b7 ${charging}`,
    updated,
    low: batteryPercent <= 15 && batteryCharging === false,
    heat,
    hot,
  };
}

export function relativeLastSeen(
  value: string | null,
  now = Date.now(),
): string {
  if (value === null) return 'Never';
  const observedAt = new Date(value);
  const elapsed = now - observedAt.getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return 'Unknown';
  if (elapsed < 60_000) return 'Just now';
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} min ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)} hr ago`;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
    observedAt,
  );
}

export function capabilitySummary(
  capabilities: Record<string, boolean | number | string> | undefined,
): string | null {
  if (!capabilities) return null;
  const labels = [];
  if (capabilities.audio === true) labels.push('Audio');
  if (capabilities.clipRecording === true) labels.push('Clip recording');
  if (capabilities.zoom === true) labels.push('Zoom');
  if (capabilities.torch === true) labels.push('Flashlight');
  const limit = capabilities.maxSimultaneousSources;
  if (typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0) {
    if (limit > 1 && capabilities.simultaneousCapture === false) {
      // Contradictory reports should not promise parallel capture.
      return labels.join(' · ') || null;
    }
    labels.push(
      limit === 1 ? 'One source at a time' : `Up to ${limit} sources at once`,
    );
  } else if (capabilities.simultaneousCapture === true) {
    labels.push('Simultaneous capture');
  }
  return labels.join(' · ') || null;
}
