import { useEffect, useRef, useState } from 'react';

import { request } from './api';
import { friendlyError } from './friendly-errors';
import { Icon } from './Icon';
import './StorageSettings.css';
import { SettingsCard, SettingsRow } from './SettingsUI';

import { readDriveStatus, type DriveStatus } from './drive-status';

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
      const next = await readDriveStatus();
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

  const connected = status?.configured && status.connected;
  const action = !status?.configured
    ? null
    : status.expired
      ? 'Reconnect'
      : !connected
        ? 'Connect'
        : !status.recordingsConnected
          ? 'Grant access'
          : null;

  return (
    <SettingsCard aria-label="Recording storage">
      <SettingsRow
        leading={<Icon name="cloud" />}
        title="Google Drive"
        description={
          !status ? (
            error ? (
              <span role="alert">Google Drive status unknown. {error}</span>
            ) : (
              <span role="status">Checking Google Drive…</span>
            )
          ) : (
            <>
              {connected && status.providerEmail && (
                <span className="drive-account">{status.providerEmail}</span>
              )}
              <span>
                {!status.configured
                  ? 'Unavailable'
                  : connected
                    ? 'Connected'
                    : status.expired
                      ? 'Expired'
                      : 'Not connected'}
              </span>
              {' · '}
              {!status.configured
                ? 'Drive is not configured on this Beacon server.'
                : connected && status.recordingsConnected
                  ? 'Clip uploads allowed'
                  : connected
                    ? 'Clip upload permission missing'
                    : 'Clip uploads unavailable'}
            </>
          )
        }
      >
        <div className="storage-actions">
          {error && (
            <button
              type="button"
              className="secondary"
              onClick={() => void load()}
            >
              Retry
            </button>
          )}
          {action && (
            <a
              className="primary button-link"
              href="/api/drive/connect?purpose=recordings"
            >
              {action}
            </a>
          )}
          {connected && (
            <>
              <button
                type="button"
                className="secondary"
                onClick={() => void change('verify')}
              >
                Verify
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => void change('disconnect')}
              >
                Disconnect
              </button>
            </>
          )}
        </div>
      </SettingsRow>
      {message && (
        <div role="status" className="settings-card-inline-message">
          {message}
        </div>
      )}
      {callback && (
        <div role="alert" className="settings-card-inline-message">
          {callback}
        </div>
      )}
    </SettingsCard>
  );
}
