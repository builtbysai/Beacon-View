import { useEffect, useRef, useState } from 'react';

import { request } from './api';
import { friendlyError } from './friendly-errors';
import { SettingsCard, SettingsRow } from './SettingsUI';

interface DriveStatus {
  connected: boolean;
  configured: boolean;
  recordingsConnected: boolean;
  /** Google stopped accepting the connection (expired or revoked). */
  expired?: boolean;
  providerEmail: string | null;
  updatedAt: string | null;
}

async function readStatus() {
  const status = await request<DriveStatus>('/api/drive/status');
  if (
    !status ||
    typeof status.configured !== 'boolean' ||
    typeof status.connected !== 'boolean' ||
    typeof status.recordingsConnected !== 'boolean' ||
    (status.expired !== undefined && typeof status.expired !== 'boolean') ||
    (status.providerEmail !== null &&
      typeof status.providerEmail !== 'string') ||
    (status.updatedAt !== null && typeof status.updatedAt !== 'string') ||
    (!status.connected && status.recordingsConnected) ||
    (status.connected && status.expired)
  )
    throw new Error('Unknown Google Drive status. Please retry.');
  return status;
}

export function GoogleDriveSettings() {
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const revision = useRef(0);
  const changing = useRef(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [callback, setCallback] = useState('');

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('drive');
    if (result === 'denied') {
      setCallback('Google Drive permission was not granted.');
    } else if (result === 'failed') {
      setCallback('Google Drive couldn’t be connected. Try again.');
    }
    // The return URL is only a hint. The authenticated status supplies the result.
    if (url.searchParams.has('drive')) {
      url.searchParams.delete('drive');
      window.history.replaceState(window.history.state, '', url.href);
    }
    void load();
    return () => {
      revision.current++;
    };
  }, []);

  async function load(outcome?: 'verify' | 'disconnect', confirmed = false) {
    const check = ++revision.current;
    setStatus(null);
    setError('');
    setMessage('');
    try {
      const next = await readStatus();
      if (check !== revision.current) return;
      setStatus(next);
      if (
        outcome === 'verify' &&
        confirmed &&
        next.configured &&
        next.connected
      )
        setMessage('Google Drive connection verified.');
      if (outcome === 'disconnect') {
        if (next.configured && !next.connected && !next.expired) {
          setCallback('');
          setMessage(
            confirmed
              ? 'Google Drive disconnected from Beacon.'
              : 'Beacon reports that Drive is now disconnected.',
          );
        } else if (next.connected && confirmed) {
          setCallback(
            'Drive still shows a connection. Check its status before disconnecting again.',
          );
        }
      }
    } catch (caught) {
      if (check !== revision.current) return;
      setError(
        friendlyError(caught, 'Google Drive status is unknown. Try again.'),
      );
    }
  }

  async function change(action: 'verify' | 'disconnect') {
    if (changing.current) return;
    changing.current = true;
    const check = ++revision.current;
    setStatus(null);
    setCallback('');
    setMessage('');
    setError('');
    const verifying = action === 'verify';
    try {
      let confirmed = false;
      try {
        const result = await request<unknown>(
          verifying ? '/api/drive/verify' : '/api/drive/connection',
          { method: verifying ? 'POST' : 'DELETE', redirect: 'error' },
        );
        // The API helper returns undefined only for an actual 204 response.
        confirmed = result === undefined;
      } catch {
        // A write may have committed even if its response was lost.
      }
      if (check !== revision.current) return;
      if (!confirmed) {
        setCallback(
          verifying
            ? 'Couldn’t verify Google Drive access.'
            : 'Couldn’t confirm the disconnect request.',
        );
      }
      // Re-read the authenticated state even after successful disconnect.
      await load(action, confirmed);
    } finally {
      changing.current = false;
    }
  }

  if (!status) {
    return error ? (
      <p role="alert">
        Google Drive status unknown. {error}{' '}
        {callback && <span>{callback} </span>}
        <button type="button" className="secondary" onClick={() => void load()}>
          Retry
        </button>
      </p>
    ) : (
      <p role="status">Checking Google Drive…</p>
    );
  }

  const connected = status.configured && status.connected;
  return (
    <SettingsCard aria-label="Google Drive">
      <SettingsRow
        title="Google Drive"
        description={
          !status.configured
            ? 'Google Drive is not configured on this Beacon server.'
            : connected
              ? status.providerEmail
                ? `Account: ${status.providerEmail}`
                : 'Drive access granted.'
              : status.expired
                ? 'Your Google Drive connection expired, so Beacon cannot save clips. Reconnect to continue.'
                : 'Store Beacon app data and optional recordings in your Drive.'
        }
      >
        {connected ? (
          <span className="pill pill-on">Connected</span>
        ) : status.configured ? (
          <>
            <span className={status.expired ? 'pill pill-warn' : 'pill'}>
              {status.expired ? 'Expired' : 'Not connected'}
            </span>
            <a
              className="secondary button-link"
              href="/api/drive/connect?purpose=recordings"
            >
              {status.expired ? 'Reconnect' : 'Connect'}
            </a>
          </>
        ) : (
          <>
            <span className="pill pill-warn">Unavailable</span>
          </>
        )}
      </SettingsRow>
      {connected && (
        <SettingsRow
          title="Cloud recording"
          description={
            status.recordingsConnected
              ? 'Beacon has permission to save clips to Drive.'
              : 'Grant one more permission to upload recorded clips.'
          }
        >
          {status.recordingsConnected ? (
            <span className="pill pill-on">Allowed</span>
          ) : (
            <a
              className="primary button-link"
              href="/api/drive/connect?purpose=recordings"
            >
              Grant access
            </a>
          )}
        </SettingsRow>
      )}
      {connected && (
        <SettingsRow title="Connection">
          <button className="secondary" onClick={() => void change('verify')}>
            Verify
          </button>
          <button className="danger" onClick={() => void change('disconnect')}>
            Disconnect
          </button>
        </SettingsRow>
      )}
      {message && (
        <p role="status" className="settings-card-inline-message">
          {message}
        </p>
      )}
      {callback && (
        <p role="alert" className="settings-card-inline-message">
          {callback}
        </p>
      )}
    </SettingsCard>
  );
}
