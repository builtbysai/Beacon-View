import type { CameraPower } from './camera-power';

export interface CameraIntent {
  deviceId: string;
  cameraId: string;
  source: string;
  mic: boolean;
  micId: string;
  power: CameraPower;
  standalone: boolean;
}

const key = 'beacon_camera_reload';
const lifetime = 30_000;

// Only a running document writes this handoff, during pagehide. A duplicate
// tab copies storage while the original document is still running.
export function prepareCameraHandoff() {
  try {
    history.replaceState(
      { ...history.state, cameraHandoff: crypto.randomUUID() },
      '',
      location.href,
    );
    return true;
  } catch {
    return false;
  }
}

export function leaveCamera(intent?: CameraIntent) {
  try {
    sessionStorage.removeItem(key);
    if (!intent) return;
    const nonce = (history.state as { cameraHandoff?: string } | null)
      ?.cameraHandoff;
    if (!nonce) return;
    sessionStorage.setItem(
      key,
      JSON.stringify({
        ...intent,
        nonce,
        at: Date.now(),
        path: location.pathname,
      }),
    );
  } catch {
    /* Storage and history are optional. */
  }
}

export function cameraReload(standalone: boolean): CameraIntent | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || location.search || location.hash || window.opener) return null;
    const navigation = performance.getEntriesByType(
      'navigation',
    )[0] as PerformanceNavigationTiming;
    if (navigation?.type !== 'reload') return null;
    const value = JSON.parse(raw) as CameraIntent & {
      nonce: string;
      at: number;
      path: string;
    };
    if (
      value.standalone !== standalone ||
      value.path !== location.pathname ||
      value.path !== (standalone ? '/camera-mode/setup' : '/camera-mode') ||
      !value.nonce ||
      value.nonce !==
        (history.state as { cameraHandoff?: string } | null)?.cameraHandoff ||
      !Number.isFinite(value.at) ||
      Date.now() < value.at ||
      Date.now() - value.at > lifetime ||
      ![value.source, value.cameraId, value.deviceId].every(
        (v) => typeof v === 'string' && v.length > 0,
      ) ||
      typeof value.mic !== 'boolean' ||
      typeof value.micId !== 'string' ||
      !['always', 'standby'].includes(value.power)
    )
      return null;
    return value;
  } catch {
    return null;
  }
}

export async function hasCaptureConsent(mic: boolean) {
  try {
    for (const name of mic ? ['camera', 'microphone'] : ['camera']) {
      if (
        (await navigator.permissions.query({ name: name as PermissionName }))
          .state !== 'granted'
      )
        return false;
    }
    return true;
  } catch {
    return false;
  }
}
