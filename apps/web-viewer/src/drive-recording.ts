import { useCallback, useEffect, useRef, useState } from 'react';

import { readDriveStatus, type DriveStatus } from './drive-status';
import { desktopBridge } from './desktop-shell';

/** Whether this owner can save recordings to Google Drive right now. */
export type DriveRecordingState =
  | 'checking'
  | 'unknown'
  | 'ready'
  | 'not_connected'
  /** Google stopped accepting the connection; the owner must reconnect. */
  | 'expired'
  /** Drive isn't configured on this Beacon server, so recording is off. */
  | 'unavailable';

export interface DriveRecording {
  state: DriveRecordingState;
  /** A connect flow is open (popup, browser tab, or system browser). */
  connecting: boolean;
  /** Why the last connect attempt failed, if it did. */
  connectError: string;
  /** Starts connecting Drive without leaving the current page, so a live
   * view or a clip waiting to upload survives. */
  connect: () => void;
  /** A request found Drive unusable; update without waiting for a poll. */
  report: (code: string | undefined) => void;
  refresh: () => void;
}

/** Server error codes that mean "fix Google Drive", not "try again". */
export function isDriveProblem(code: string | undefined): boolean {
  return code === 'drive_reconnect_required' || code === 'drive_not_connected';
}

export const DRIVE_CONNECT_URL = '/api/drive/connect?purpose=recordings';
/** Message the connect popup posts to the page that opened it. */
export const DRIVE_CONNECT_MESSAGE = 'beacon:drive-connect';
const POLL_MS = 3_000;
const CONNECT_TIMEOUT_MS = 10 * 60_000;
/** Focus checks are cheap (the server re-checks Google at most hourly), but
 * there's no need to repeat one within this window. */
const FOCUS_RECHECK_MS = 30_000;

export function driveRecordingState(status: DriveStatus): DriveRecordingState {
  if (!status.configured) return 'unavailable';
  if (status.recordingsConnected) return 'ready';
  return status.expired ? 'expired' : 'not_connected';
}

/** iOS/Android home-screen apps keep their own cookies; a popup would open
 * in a browser that isn't signed in, so they connect in the same window. */
function installedWebApp(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

/** `initialDelayMs` puts off the first check when nothing on screen needs it yet, so a background
 * reminder never competes with the page's own first requests. */
export function useDriveRecording(
  enabled: boolean,
  initialDelayMs = 0,
): DriveRecording {
  const [state, setState] = useState<DriveRecordingState>('checking');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const revision = useRef(0);
  const checkedAt = useRef(0);
  const poll = useRef<number | null>(null);
  const deadline = useRef(0);
  const popup = useRef<Window | null>(null);

  const stopWaiting = useCallback(() => {
    if (poll.current !== null) window.clearInterval(poll.current);
    poll.current = null;
    popup.current = null;
    setConnecting(false);
  }, []);

  const refresh = useCallback(
    async (afterConsent = false): Promise<void> => {
      if (!enabled) return;
      setConnectError('');
      const check = ++revision.current;
      setState((current) =>
        afterConsent || current === 'ready' ? 'checking' : current,
      );
      try {
        const next = driveRecordingState(await readDriveStatus());
        if (check !== revision.current) return;
        checkedAt.current = Date.now();
        setState(next);
        if (next === 'ready') {
          stopWaiting();
          setConnectError('');
        }
        if (afterConsent && (next === 'not_connected' || next === 'expired')) {
          setConnectError(
            'Recording access was not confirmed. Check Google Drive permissions and try again.',
          );
        }
      } catch {
        if (check === revision.current) {
          checkedAt.current = 0;
          setState('unknown');
        }
      }
    },
    [enabled, stopWaiting],
  );

  useEffect(() => {
    if (!enabled) {
      stopWaiting();
      setState('checking');
      setConnectError('');
      checkedAt.current = 0;
      return;
    }
    const first = window.setTimeout(() => void refresh(), initialDelayMs);
    function recheck() {
      if (document.visibilityState !== 'visible') return;
      if (
        poll.current === null &&
        Date.now() - checkedAt.current < FOCUS_RECHECK_MS
      )
        return;
      void refresh();
    }
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      revision.current++;
      window.clearTimeout(first);
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [enabled, initialDelayMs, refresh, stopWaiting]);

  // The connect popup reports how Google's consent ended.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (
        !enabled ||
        !popup.current ||
        event.source !== popup.current ||
        event.origin !== window.location.origin
      )
        return;
      const data = event.data as { result?: unknown; type?: unknown } | null;
      if (data?.type !== DRIVE_CONNECT_MESSAGE) return;
      if (
        data.result !== 'connected' &&
        data.result !== 'failed' &&
        data.result !== 'denied'
      )
        return;
      stopWaiting();
      if (data.result === 'connected') {
        void refresh(true);
        return;
      }
      revision.current++;
      setConnectError(
        data.result === 'denied'
          ? 'Google Drive permission wasn’t granted. Try again when ready.'
          : 'Google Drive couldn’t be connected. Try again.',
      );
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [enabled, refresh, stopWaiting]);

  useEffect(() => stopWaiting, [stopWaiting]);

  const connect = useCallback(() => {
    if (
      !enabled ||
      poll.current !== null ||
      (state !== 'not_connected' && state !== 'expired')
    )
      return;
    revision.current++;
    setConnectError('');
    if (!desktopBridge() && installedWebApp()) {
      window.location.assign(DRIVE_CONNECT_URL);
      return;
    }
    // The desktop app turns this into "Continue in your browser"; a browser
    // opens Google's consent in a small window over this page.
    const opened = window.open(
      DRIVE_CONNECT_URL,
      'beacon-drive-connect',
      'popup,width=520,height=720',
    );
    if (!opened && !desktopBridge()) {
      setConnectError(
        'Your browser blocked the Google Drive window. Allow pop-ups for Beacon, then try again.',
      );
      return;
    }
    popup.current = opened;
    setConnecting(true);
    deadline.current = Date.now() + CONNECT_TIMEOUT_MS;
    poll.current = window.setInterval(() => {
      if (Date.now() > deadline.current) {
        revision.current++;
        stopWaiting();
        setConnectError('Google Drive access was not confirmed. Try again.');
        return;
      }
      void refresh();
    }, POLL_MS);
  }, [enabled, refresh, state, stopWaiting]);

  const report = useCallback(
    (code: string | undefined) => {
      if (!enabled || !isDriveProblem(code)) return;
      stopWaiting();
      setConnectError('');
      revision.current++;
      if (code === 'drive_reconnect_required') setState('expired');
      else if (code === 'drive_not_connected') setState('not_connected');
    },
    [enabled, stopWaiting],
  );

  const refreshNow = useCallback(() => void refresh(), [refresh]);

  return {
    connect,
    connectError,
    connecting,
    refresh: refreshNow,
    report,
    state: enabled ? state : 'unavailable',
  };
}

/** In the connect popup: tell the opener how consent ended and close.
 * Returns true when this window is that popup. */
export function finishDriveConnectPopup(): boolean {
  const result = new URLSearchParams(window.location.search).get('drive');
  if (
    !['connected', 'denied', 'failed'].includes(result ?? '') ||
    !window.opener
  )
    return false;
  try {
    (window.opener as Window).postMessage(
      { result, type: DRIVE_CONNECT_MESSAGE },
      window.location.origin,
    );
  } catch {
    return false;
  }
  window.close();
  return true;
}
