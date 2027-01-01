import { useEffect, useRef, useState } from 'react';
import { request } from './api';
import { interpretDiagnostics } from './diagnostic-report';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function SetupHealthCheck() {
  const [checking, setChecking] = useState(false);
  const [results, setResults] = useState<string[] | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  async function check() {
    controller.current?.abort();
    const pending = new AbortController();
    controller.current = pending;
    setChecking(true);
    setResults(null);
    const options = { signal: pending.signal };
    const [connections, drive, alerts] = await Promise.allSettled([
      request<unknown>('/api/diagnostics', options),
      request<unknown>('/api/drive/status', options),
      request<unknown>('/api/notification-preferences', options),
    ]);
    if (pending.signal.aborted) return;
    const snapshot = interpretDiagnostics(
      connections.status === 'fulfilled' ? connections.value : null,
      new Date(),
    );
    const driveStatus = record(
      drive.status === 'fulfilled' ? drive.value : null,
    );
    const preferences = record(
      alerts.status === 'fulfilled' ? alerts.value : null,
    ).preferences;
    const enabled =
      Array.isArray(preferences) &&
      preferences.some((value) => {
        const preference = record(value);
        return (
          preference.motionEnabled === true ||
          preference.offlineEnabled === true
        );
      });
    const preferencesKnown =
      Array.isArray(preferences) &&
      preferences.every((value) => {
        const preference = record(value);
        return (
          typeof preference.motionEnabled === 'boolean' &&
          typeof preference.offlineEnabled === 'boolean'
        );
      });
    setResults([
      window.isSecureContext && typeof RTCPeerConnection !== 'undefined'
        ? 'Viewer: secure connection and WebRTC available. Open a camera to test video and audio.'
        : 'Viewer: use a supported browser over HTTPS to watch cameras.',
      snapshot.unavailable.includes('cameras') ||
      snapshot.cameras.some((camera) => camera.availability === 'unknown')
        ? 'Camera connectivity: could not be checked. Retry when Beacon is reachable.'
        : snapshot.cameras.length === 0
          ? 'Camera connectivity: no cameras paired. Add a camera first.'
          : `Camera connectivity: ${snapshot.cameras.filter((camera) => camera.availability === 'online').length} of ${snapshot.cameras.length} cameras online. Review offline cameras and intentional privacy pauses on the camera device.`,
      typeof driveStatus.configured !== 'boolean' ||
      typeof driveStatus.recordingsConnected !== 'boolean' ||
      (driveStatus.expired !== undefined &&
        typeof driveStatus.expired !== 'boolean')
        ? 'Recording connection: could not be checked.'
        : !driveStatus.configured
          ? 'Recording connection: Google Drive is unavailable on this server.'
          : driveStatus.expired
            ? 'Recording connection: reconnect Google Drive in Data & storage.'
            : driveStatus.recordingsConnected
              ? 'Recording connection: Google Drive connected. Make a short, explicitly requested test clip and play it back to verify recording.'
              : 'Recording connection: connect Google Drive for recordings in Data & storage.',
      enabled
        ? 'Alert preferences: enabled for at least one device. Snooze and quiet hours may delay motion alerts. Check Notifications on the receiving device and test delivery.'
        : preferencesKnown
          ? 'Alert preferences: no motion or offline alerts enabled. Review Notifications if you want these alerts.'
          : 'Alert preferences: could not be checked.',
    ]);
    setChecking(false);
  }

  return (
    <section className="diagnostic-section setup-health-check">
      <h3>Setup health check</h3>
      <p>
        Check browser support, recording storage and alert preferences. No
        capture or test alerts start.
      </p>
      <button
        type="button"
        className="secondary"
        disabled={checking}
        onClick={() => void check()}
      >
        {checking ? 'Checking setup…' : 'Check setup'}
      </button>
      {results && (
        <ul aria-live="polite">
          {results.map((result) => (
            <li key={result}>{result}</li>
          ))}
        </ul>
      )}
      <p>
        Check camera and microphone permissions on the camera device itself.
        These checks cannot confirm capture or override privacy mode.
      </p>
      <p>
        <a href="/">Open cameras</a> ·{' '}
        <a href="/settings?section=notifications">Notifications</a> ·{' '}
        <a href="/settings?section=data">Data &amp; storage</a>
      </p>
    </section>
  );
}
