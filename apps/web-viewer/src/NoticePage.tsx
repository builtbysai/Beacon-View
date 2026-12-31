import { useEffect, useState } from 'react';
import { ApiError, request } from './api';
import { BrowserSessions } from './BrowserSessions';
import { forgetPendingNotice } from './email-links';
import { Brand } from './Icon';
import { SettingsCard, SettingsRow } from './SettingsUI';
import './NoticePage.css';

interface Notice {
  at: string;
  browser: string | null;
  detail: string[];
  kind: string;
  title: string;
}

/**
 * Shows the change, then what to do about it. Opening it changes nothing; every step waits for a press.
 */
export function NoticePage({
  id,
  email,
  passkeysAvailable = false,
  onDone,
  onSignedOut,
}: {
  id: string;
  email: string;
  passkeysAvailable?: boolean;
  onDone: (href?: string) => void;
  onSignedOut: () => void;
}) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [missing, setMissing] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [ended, setEnded] = useState(0);

  function leave(href?: string) {
    forgetPendingNotice();
    onDone(href);
  }

  useEffect(() => {
    let active = true;
    void request<Notice>(`/api/account/notices/${id}`)
      .then((result) => {
        if (active) setNotice(result);
      })
      .catch((caught: unknown) => {
        if (active)
          setMissing(
            caught instanceof ApiError && caught.status === 404
              ? 'This change is not on the account you are signed in to. If you have another account, sign in to that one. You can still secure this one below.'
              : 'This change couldn’t be loaded. You can still secure your account below.',
          );
      });
    return () => {
      active = false;
    };
  }, [id]);

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setError('');
    setDone('');
    try {
      setDone(await work());
    } catch {
      setError('That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="notice-page">
      <Brand />
      <h1>
        {notice?.title ?? (missing ? 'Secure your account.' : 'Loading…')}
      </h1>
      {notice && (
        <>
          <ul className="notice-facts">
            {[
              ...notice.detail,
              notice.browser && `From ${notice.browser}`,
              new Date(notice.at).toLocaleString([], {
                dateStyle: 'long',
                timeStyle: 'short',
              }),
            ]
              .filter(Boolean)
              .map((line) => (
                <li key={line}>{line}</li>
              ))}
          </ul>
          <p>If this was you, there is nothing to do.</p>
          <button className="secondary" onClick={() => leave()} type="button">
            It was me
          </button>
        </>
      )}
      {missing && <p role="alert">{missing}</p>}
      <h2>If it wasn’t you</h2>
      {error && <p role="alert">{error}</p>}
      {done && <p role="status">{done}</p>}
      <SettingsCard>
        {passkeysAvailable && (
          <SettingsRow
            title="Review passkeys"
            description="Remove any passkey you do not recognize. Changing your password alone does not remove passkeys."
          >
            <button
              className="secondary"
              type="button"
              onClick={() => leave('/settings?section=account')}
            >
              Review passkeys
            </button>
          </SettingsRow>
        )}
        <SettingsRow
          title="Sign out everyone else"
          description="Every browser and phone except this one has to sign in again."
        >
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await request('/api/account/sessions/end-others', {
                  method: 'POST',
                });
                setEnded((count) => count + 1);
                return 'Every other browser was signed out.';
              })
            }
            type="button"
          >
            Sign out others
          </button>
        </SettingsRow>
        <SettingsRow
          title="Household and cameras"
          description="Remove anyone or any camera you don’t know, and turn off guest links."
        >
          <button
            className="secondary"
            onClick={() => leave('/settings?section=access')}
            type="button"
          >
            Review access
          </button>
        </SettingsRow>
        <SettingsRow
          title="Choose a new password"
          description="We email you a link. Using it signs out every browser, this one too, so do this last."
        >
          <button
            className="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await request('/api/auth/password-reset/request', {
                  body: JSON.stringify({ email }),
                  method: 'POST',
                });
                return 'Check your email for the link.';
              })
            }
            type="button"
          >
            Email me a link
          </button>
        </SettingsRow>
      </SettingsCard>
      <SettingsCard aria-label="Signed-in devices">
        <BrowserSessions key={ended} onCurrentRevoked={onSignedOut} />
      </SettingsCard>
      <button className="secondary" onClick={() => leave()} type="button">
        Done
      </button>
    </main>
  );
}
