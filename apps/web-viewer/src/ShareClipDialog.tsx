import { useEffect, useState } from 'react';

import { request } from './api';
import { Icon } from './Icon';
import { ModalDialog } from './ModalDialog';
import './ShareClipDialog.css';

interface ActiveLink {
  id: string;
  expiresAt: string;
}

interface CreatedLink {
  id: string;
  url: string;
  expiresAt: string;
}

function isCurrentLink(
  link: ActiveLink | null | undefined,
): link is ActiveLink {
  if (
    typeof link?.id !== 'string' ||
    !link.id.trim() ||
    typeof link.expiresAt !== 'string'
  )
    return false;
  const expiry = Date.parse(link.expiresAt);
  // Both share routes serialize UTC timestamps with Date.toISOString().
  return (
    expiry > Date.now() && new Date(expiry).toISOString() === link.expiresAt
  );
}

function formatExpiry(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

/** Owner-only: create, inspect, or revoke the one active share link for a
 * clip. The raw token is only ever shown once, right after creation --
 * matching how a pairing code or invitation link works. See ADR 0077. */
export function ShareClipDialog({
  recordingId,
  cameraName,
  onClose,
}: {
  recordingId: string;
  cameraName: string;
  onClose: () => void;
}) {
  const [retryCheck, setRetryCheck] = useState(0);
  const [checkFailed, setCheckFailed] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [custom, setCustom] = useState('');
  const [checking, setChecking] = useState(true);
  const [activeLink, setActiveLink] = useState<ActiveLink | null>(null);
  const [hours, setHours] = useState(24);
  const [consent, setConsent] = useState(false);
  const [created, setCreated] = useState<CreatedLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setCheckFailed(false);
    setReplacing(false);
    setChecking(true);
    setError('');
    setConsent(false);
    setCreated(null);
    setActiveLink(null);
    void request<{ active: ActiveLink | null }>(
      `/api/recordings/${recordingId}/share-links`,
    )
      .then((result) => {
        if (cancelled) return;
        if (result.active !== null && !isCurrentLink(result.active)) {
          setCheckFailed(true);
          return;
        }
        setActiveLink(result.active);
      })
      .catch(() => {
        if (cancelled) return;
        setCheckFailed(true);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [recordingId, retryCheck]);

  const duration = hours === 0 ? Number(custom) : hours;
  const valid = Number.isInteger(duration) && duration >= 1 && duration <= 72;
  const expiry = created?.expiresAt ?? activeLink?.expiresAt;
  useEffect(() => {
    if (!expiry) return;
    const remaining = Date.parse(expiry) - Date.now();
    const timer = window.setTimeout(
      () => {
        setCreated(null);
        setActiveLink(null);
        setReplacing(false);
        setConsent(false);
        setCopied(false);
        setCheckFailed(true);
      },
      Math.max(0, remaining),
    );
    return () => window.clearTimeout(timer);
  }, [expiry]);
  async function shareLink(url: string) {
    try {
      await navigator.share({ url });
    } catch (err) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'name' in err &&
        err.name === 'AbortError'
      )
        return;
      setError('Sharing is unavailable. Copy the link instead.');
    }
  }

  async function createLink() {
    if (!valid || !consent || busy || checking || checkFailed) return;
    setBusy(true);
    setError('');
    try {
      const result = await request<CreatedLink>(
        `/api/recordings/${recordingId}/share-links`,
        {
          body: JSON.stringify({ expiresInHours: duration }),
          method: 'POST',
        },
      );
      if (
        !isCurrentLink(result) ||
        typeof result.url !== 'string' ||
        !result.url.trim()
      ) {
        setCheckFailed(true);
        setConsent(false);
        setActiveLink(null);
        setReplacing(false);
        return;
      }
      setConsent(false);
      setReplacing(false);
      setCreated({
        id: result.id,
        url: result.url,
        expiresAt: result.expiresAt,
      });
      setActiveLink(null);
    } catch {
      // A lost response is not proof the write failed. Read status before
      // permitting another creation or replacement.
      setCheckFailed(true);
      setConsent(false);
      setCreated(null);
      setActiveLink(null);
      setReplacing(false);
    } finally {
      setBusy(false);
    }
  }

  async function revokeLink(linkId: string) {
    setBusy(true);
    setError('');
    try {
      await request(`/api/recordings/share-links/${linkId}`, {
        method: 'DELETE',
      });
      setActiveLink(null);
      setCreated(null);
      setCopied(false);
      setConsent(false);
    } catch {
      // The server may already have revoked this link.
      setCheckFailed(true);
      setConsent(false);
      setCreated(null);
      setActiveLink(null);
      setReplacing(false);
      setCopied(false);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink(url: string) {
    setError('');
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 3_000);
    } catch {
      setError('Couldn’t copy the link. Select it and copy it manually.');
    }
  }

  return (
    <ModalDialog labelledBy="share-clip-title" onDismiss={onClose}>
      <section aria-labelledby="share-clip-title" className="share-clip-modal">
        <div className="share-clip-header">
          <h2 id="share-clip-title">Share {cameraName} clip</h2>
          <button type="button" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        {(checkFailed || error) && (
          <p role="alert" className="share-clip-error">
            {checkFailed
              ? 'Couldn’t verify the share link status. Try again.'
              : error}
          </p>
        )}

        {checking ? (
          <p role="status">Checking for an existing link…</p>
        ) : checkFailed ? (
          <button
            type="button"
            className="btn secondary"
            autoFocus
            onClick={() => setRetryCheck((n) => n + 1)}
          >
            Retry check
          </button>
        ) : created ? (
          <div className="share-clip-result">
            <p>
              Anyone with this link can view this clip until{' '}
              {formatExpiry(created.expiresAt)}.
            </p>
            <div className="share-clip-linkrow">
              <input
                type="text"
                readOnly
                value={created.url}
                aria-label="Share link"
                onFocus={(event) => event.currentTarget.select()}
              />
              <button
                type="button"
                className="btn secondary"
                onClick={() => void copyLink(created.url)}
              >
                {copied ? 'Copied' : 'Copy link'}
              </button>
            </div>
            <div className="share-clip-actions">
              {typeof navigator.share === 'function' && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={busy}
                  onClick={() => void shareLink(created.url)}
                >
                  Share via device
                </button>
              )}
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => void revokeLink(created.id)}
              >
                Revoke link
              </button>
            </div>
            <button type="button" className="btn secondary" onClick={onClose}>
              Done
            </button>
          </div>
        ) : activeLink && !replacing ? (
          <div className="share-clip-active">
            <p>
              A link for this clip is active until{' '}
              {formatExpiry(activeLink.expiresAt)}. Anyone who has it can view
              the clip until then.
            </p>
            <div className="share-clip-actions">
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                autoFocus={retryCheck > 0}
                onClick={() => void revokeLink(activeLink.id)}
              >
                {busy ? 'Revoking…' : 'Revoke link'}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => setReplacing(true)}
              >
                Replace with a new link
              </button>
            </div>
          </div>
        ) : (
          <div className="share-clip-create">
            <label className="share-clip-duration">
              Link expires after
              <select
                autoFocus={retryCheck > 0}
                value={hours}
                onChange={(event) => setHours(Number(event.target.value))}
              >
                <option value={1}>1 hour</option>
                <option value={24}>24 hours</option>
                <option value={48}>48 hours</option>
                <option value={72}>72 hours</option>
                <option value={0}>Custom</option>
              </select>
            </label>
            {hours === 0 && (
              <label className="share-clip-duration">
                Hours (1–72)
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={72}
                  step={1}
                  required
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                  aria-invalid={!valid}
                />
              </label>
            )}
            {activeLink && (
              <p>
                The current link stays active until you create its replacement
                or it expires.{' '}
                <button
                  className="btn secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setReplacing(false);
                    setConsent(false);
                  }}
                >
                  Keep current link
                </button>
              </p>
            )}
            <label className="share-clip-consent">
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              I understand anyone with this link can view this clip without a
              Beacon account until it expires or I revoke it.
            </label>
            <button
              type="button"
              className="btn primary"
              disabled={!consent || busy || !valid}
              onClick={() => void createLink()}
            >
              {busy ? 'Creating…' : 'Create link'}
            </button>
          </div>
        )}
      </section>
    </ModalDialog>
  );
}
