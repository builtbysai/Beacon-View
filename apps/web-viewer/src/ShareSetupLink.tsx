import { useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon';
import './ShareSetupLink.css';

type Result = 'shared' | 'copied' | 'manual' | 'cancelled' | '';

/** One user-initiated share. Never fall back to copying after cancellation,
 * or if the code has changed, expired, or is being revoked. */
export function ShareSetupLink({
  url,
  expiresAt,
  disabled = false,
  label = 'Share setup link',
  primary = false,
}: {
  url: string;
  expiresAt: number;
  disabled?: boolean;
  label?: string;
  primary?: boolean;
}) {
  const [result, setResult] = useState<Result>('');
  const [busy, setBusy] = useState(false);
  const current = useRef<{ url: string; expiresAt: number } | null>(null);
  const working = useRef(false);
  useLayoutEffect(() => {
    current.current = disabled ? null : { url, expiresAt };
    return () => {
      current.current = null;
    };
  }, [url, expiresAt, disabled]);

  const valid = () => {
    const active = current.current;
    return (
      active !== null &&
      active.url === url &&
      active.expiresAt === expiresAt &&
      Date.now() < active.expiresAt
    );
  };

  async function share() {
    if (working.current || !valid()) return;
    working.current = true;
    setBusy(true);
    setResult('');
    try {
      const data = { url };
      if (typeof navigator.share === 'function') {
        try {
          if (!navigator.canShare || navigator.canShare(data)) {
            await navigator.share(data);
            if (valid()) setResult('shared');
            return;
          }
        } catch (error) {
          if (
            typeof error === 'object' &&
            error !== null &&
            'name' in error &&
            error.name === 'AbortError'
          ) {
            if (valid()) setResult('cancelled');
            return;
          }
        }
      }
      if (!valid()) return;
      try {
        await navigator.clipboard.writeText(url);
        if (valid()) setResult('copied');
      } catch {
        if (valid()) setResult('manual');
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="setup-link-share">
      <button
        className={primary ? 'btn primary' : 'btn secondary'}
        disabled={
          disabled ||
          busy ||
          !Number.isFinite(expiresAt) ||
          Date.now() >= expiresAt
        }
        type="button"
        onClick={() => void share()}
      >
        <Icon name="share" /> {label}
      </button>
      {!disabled && (
        <div className="setup-link-status" role="status">
          {result === 'shared' && 'Share opened'}
          {result === 'copied' && 'Link copied'}
          {result === 'cancelled' && 'Sharing cancelled'}
          {result === 'manual' && (
            <label>
              Sharing and copying are unavailable. Select the link to copy it.
              <input
                aria-label="Setup link"
                readOnly
                value={url}
                onFocus={(event) => event.target.select()}
              />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
