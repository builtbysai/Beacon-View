import { useEffect, useRef, useState } from 'react';

import { ApiError, request } from './api';
import { friendlyError } from './friendly-errors';
import { downloadBlob } from './browser-download';
import { Brand, CameraSetupLink } from './Icon';
import './PublicEditorial.css';
import {
  extensionForRecordingMime,
  loadSharedRecordingForPlayback,
} from './recording-playback';
import './RecordingLibrary.css';
import './ShareClipDialog.css';

type Status = 'checking' | 'invalid' | 'unavailable' | 'ready';

function formatExpiry(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

/** The public, no-account counterpart to the owner's own clip playback:
 * opening /shared/:token checks the link is still valid, then lets the
 * visitor decrypt and view (or save) exactly that one clip -- nothing else
 * about the household is ever exposed. See ADR 0077. */
export function SharedRecordingPage() {
  const token = window.location.pathname.slice('/shared/'.length);
  const grant = useRef<{
    controller: AbortController;
    allowed: () => boolean;
    token: string;
  } | null>(null);
  const [status, setStatus] = useState<Status>('checking');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingClip, setLoadingClip] = useState(false);
  const [error, setError] = useState('');
  const [playback, setPlayback] = useState<{
    url: string;
    type: string;
  } | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let deadline = 0;
    let nextCheck = 0;
    let expiry = 0;
    let pending = false;
    function release() {
      controller.abort();
      window.clearTimeout(deadline);
      window.clearTimeout(nextCheck);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      if (grant.current?.controller === controller) grant.current = null;
    }
    function end(next: 'invalid' | 'unavailable') {
      if (signal.aborted) return;
      release();
      setPlayback(null);
      setLoadingClip(false);
      setStatus(next);
    }
    const activeGrant = {
      controller,
      token,
      allowed() {
        if (signal.aborted || grant.current !== activeGrant) return false;
        if (!expiry || Date.now() >= expiry) {
          end('invalid');
          return false;
        }
        return true;
      },
    };
    async function validate() {
      if (pending || signal.aborted) return;
      if (expiry && Date.now() >= expiry) {
        end('invalid');
        return;
      }
      pending = true;
      window.clearTimeout(nextCheck);
      try {
        const result = await request<{ expiresAt: string }>(
          `/api/shared-recordings/${encodeURIComponent(token)}`,
          { signal, referrerPolicy: 'no-referrer' },
        );
        if (signal.aborted) return;
        const until = Date.parse(result.expiresAt);
        if (!Number.isFinite(until) || until <= Date.now()) {
          end('invalid');
          return;
        }
        expiry = expiry ? Math.min(expiry, until) : until;
        window.clearTimeout(deadline);
        deadline = window.setTimeout(
          () => end('invalid'),
          Math.min(expiry - Date.now(), 72 * 3600000),
        );
        grant.current = activeGrant;
        setExpiresAt(new Date(expiry).toISOString());
        setStatus('ready');
        // Owner can revoke after the first authorized download. Preserve the
        // existing lookup allowance (30/h), even for a long open tab.
        nextCheck = window.setTimeout(() => void validate(), 180000);
      } catch (caught) {
        end(
          caught instanceof ApiError && caught.status === 404
            ? 'invalid'
            : 'unavailable',
        );
      } finally {
        pending = false;
      }
    }
    function resume() {
      if (document.visibilityState !== 'visible' || signal.aborted) return;
      if (expiry && Date.now() >= expiry) end('invalid');
    }
    function leave() {
      end('unavailable');
    }
    setStatus('checking');
    setPlayback(null);
    setLoadingClip(false);
    setExpiresAt(null);
    setError('');
    void validate();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pagehide', leave);
    return () => {
      release();
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pagehide', leave);
    };
  }, [token, attempt]);

  async function openClip(save: boolean) {
    const current = grant.current;
    if (
      !current ||
      current.token !== token ||
      loadingClip ||
      !current.allowed()
    )
      return;
    const controller = current.controller;
    setLoadingClip(true);
    setError('');
    try {
      const blob = await loadSharedRecordingForPlayback(
        token,
        controller.signal,
      );
      if (!current.allowed()) return;
      if (save) {
        downloadBlob(
          blob,
          `beacon-shared-clip.${extensionForRecordingMime(blob.type)}`,
        );
        return;
      }
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(blob);
      urlRef.current = url;
      setPlayback({ type: blob.type, url });
    } catch (caught) {
      if (!current.allowed()) return;
      setError(
        friendlyError(
          caught,
          'This clip could not be opened. Check the link and try again.',
        ),
      );
    } finally {
      if (grant.current === current) setLoadingClip(false);
    }
  }

  if (status === 'checking')
    return (
      <main className="public-editorial editorial-status-shell">
        <section className="trust-page" aria-labelledby="shared-clip-title">
          <a className="ed-status-brand" href="/" aria-label="Beacon View home">
            <img
              className="ed-pair-icon"
              src="/icons/icon-192.png"
              alt=""
              width={64}
              height={64}
            />
          </a>

          <h1 id="shared-clip-title">Checking link…</h1>
        </section>
      </main>
    );

  if (status === 'invalid')
    return (
      <main className="public-editorial editorial-status-shell">
        <section className="trust-page" aria-labelledby="shared-clip-title">
          <a className="ed-status-brand" href="/" aria-label="Beacon View home">
            <img
              className="ed-pair-icon"
              src="/icons/icon-192.png"
              alt=""
              width={64}
              height={64}
            />
          </a>

          <h1 id="shared-clip-title">This link is no longer available.</h1>
          <p className="trust-lead">
            It may have expired or been revoked by whoever shared it. Ask them
            for a new link.
          </p>
          <a className="secondary button-link" href="/">
            Return to Beacon
          </a>
        </section>
      </main>
    );

  if (status === 'unavailable')
    return (
      <main className="public-editorial editorial-status-shell">
        <section className="trust-page" aria-labelledby="shared-clip-title">
          <a className="ed-status-brand" href="/" aria-label="Beacon View home">
            <img
              className="ed-pair-icon"
              src="/icons/icon-192.png"
              alt=""
              width={64}
              height={64}
            />
          </a>

          <h1 id="shared-clip-title">Couldn’t connect right now.</h1>
          <p className="trust-lead">
            Check your connection and try again. Your link may still be valid.
          </p>
          <button
            className="btn secondary"
            type="button"
            onClick={() => setAttempt((current) => current + 1)}
          >
            Try again
          </button>
        </section>
      </main>
    );

  return (
    <main className="shell trust-shell pair-link-shell">
      <section className="trust-page" aria-labelledby="shared-clip-title">
        <a className="trust-brand" href="/" aria-label="Beacon View home">
          <Brand />
        </a>
        <p className="eyebrow">Shared clip</p>
        <h1 id="shared-clip-title">Someone shared a clip with you.</h1>
        {expiresAt && (
          <p className="trust-lead">
            This link is available until {formatExpiry(expiresAt)}.
          </p>
        )}
        {error && (
          <p role="alert" style={{ color: 'var(--status-error)' }}>
            {error}
          </p>
        )}
        {!playback ? (
          <div className="share-clip-actions">
            <button
              type="button"
              className="btn primary"
              disabled={loadingClip}
              onClick={() => void openClip(false)}
            >
              {loadingClip ? 'Loading…' : 'Play clip'}
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={loadingClip}
              onClick={() => void openClip(true)}
            >
              Download
            </button>
          </div>
        ) : (
          <div className="shared-clip-viewer">
            <video
              aria-label="Shared clip"
              controls
              autoPlay
              playsInline
              src={playback.url}
            />
          </div>
        )}
        {!error && <CameraSetupLink />}
      </section>
    </main>
  );
}
