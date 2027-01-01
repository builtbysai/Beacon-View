import { useEffect, useRef, useState } from 'react';
import { androidApp, isAndroidApp, onAndroidScreenshot } from './android-shell';
import { Icon } from './Icon';
import { SettingsRow } from './SettingsUI';
import { Switch } from './Switch';
import './ScreenshotShare.css';

/** Explicit opt-in on this device; older native apps and ordinary browsers do not show it. */
export function ScreenshotShareSettings() {
  const [state, setState] = useState<{
    supported: boolean;
    enabled: boolean;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (isAndroidApp())
      void androidApp.hello().then(
        (hello) => {
          if (active) setState(hello.screenshotHints);
        },
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, []);
  if (!state?.supported) return null;
  async function change(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      setState(await androidApp.screenshotHints(enabled));
    } catch {
      setError('Could not change screenshot suggestions.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <SettingsRow
        title="Screenshot sharing suggestions"
        description="For supported Android screenshots, offer to share a link to the current page. No image is read or sent, and Android shows a detection notice."
      >
        <Switch
          label="Screenshot sharing suggestions"
          checked={state.enabled}
          disabled={busy}
          onChange={(next) => void change(next)}
        />
      </SettingsRow>
      {error && (
        <p role="status" className="settings-card-inline-message">
          {error}
        </p>
      )}
    </>
  );
}

/** A transient on-device suggestion; only a deliberate tap opens Android's share chooser. */
export function ScreenshotShareHint() {
  const [show, setShow] = useState(false);
  const [expired, setExpired] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!isAndroidApp()) return;
    function close() {
      setShow(false);
      if (timer.current) clearTimeout(timer.current);
    }
    const stop = onAndroidScreenshot(() => {
      setExpired(false);
      setShow(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(close, 12_000);
    });
    const visibility = () => {
      if (document.hidden) close();
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', visibility);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  if (!show) return null;
  return (
    <div className="screenshot-share-hint">
      <span role="status">
        {expired ? 'Link suggestion expired.' : 'Share a link to this page?'}
      </span>
      {!expired && (
        <button
          className="primary"
          type="button"
          onClick={() => {
            setShow(false);
            void androidApp.shareScreenshotContext().catch(() => {
              setExpired(true);
              setShow(true);
            });
          }}
        >
          Share link
        </button>
      )}
      <button
        className="quiet-button screenshot-share-dismiss"
        aria-label="Dismiss share suggestion"
        type="button"
        onClick={() => setShow(false)}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
