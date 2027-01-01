import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import { ShareSetupLink } from './ShareSetupLink';
import { ModalDialog } from './ModalDialog';
import { browserCameraSetupLink, pairingLink } from './app-navigation';
import type { PairingLifecycle } from './lifecycle';
import { Icon } from './Icon';
import './PairingDialog.css';

type PairingDialogProps = {
  busy: boolean;
  code: string;
  error: string;
  state: PairingLifecycle;
  expiresAt: number;
  onDismiss: () => void;
  onRetry: () => void;
  reconnecting?: boolean;
};

export function PairingDialog({
  busy,
  code,
  error,
  state,
  expiresAt,
  onDismiss,
  onRetry,
  reconnecting = false,
}: PairingDialogProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!code) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [code]);
  const expired =
    Boolean(code) &&
    (!Number.isFinite(expiresAt) || expiresAt <= Math.max(now, Date.now()));
  const seconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  return (
    <ModalDialog labelledBy="pair-title" onDismiss={onDismiss}>
      <section aria-labelledby="pair-title" className="pair-modal">
        {state === 'completed' ? (
          <div className="pair-success" role="status">
            <span className="icon" aria-hidden="true">
              <Icon name="check" />
            </span>
            <h2 id="pair-title">Camera connected</h2>
            <p>Taking you to Cameras...</p>
          </div>
        ) : (
          <>
            <div className="pair-mh">
              <div className="pair-eyebrow">
                {reconnecting ? 'Reconnect' : 'Add device'}
              </div>
              <h2 id="pair-title">
                {reconnecting ? 'Reconnect camera' : 'Pair another device'}
              </h2>
              <p>
                {reconnecting
                  ? 'On the disconnected Android camera, scan this code to restore its existing settings.'
                  : 'Open this one-time setup link on an Android device or any browser with a camera.'}
              </p>
            </div>

            {code && !expired ? (
              <div className="pairbody" role="status">
                <div className="pair-qr">
                  <QRCodeSVG
                    aria-label="Beacon pairing QR code"
                    bgColor="#ffffff"
                    fgColor="#101820"
                    level="M"
                    marginSize={0}
                    size={180}
                    title="Open on the camera device"
                    value={pairingLink(code)}
                  />
                </div>
                <div className="pair-code">
                  <h3>One-time pairing code</h3>
                  <div className="big">{code}</div>
                  <p>
                    Expires in {Math.floor(seconds / 60)}:
                    {String(seconds % 60).padStart(2, '0')}
                  </p>
                  <ShareSetupLink
                    key={pairingLink(code)}
                    url={pairingLink(code)}
                    expiresAt={expiresAt}
                    disabled={busy || state !== 'waiting'}
                  />
                  {!reconnecting && (
                    <ShareSetupLink
                      key={browserCameraSetupLink(code)}
                      url={browserCameraSetupLink(code)}
                      label="Share browser camera link"
                      expiresAt={expiresAt}
                      disabled={busy || state !== 'waiting'}
                    />
                  )}
                  {!reconnecting && (
                    <p className="pair-link-hint">
                      Send the browser camera link to a device you own. It opens
                      Camera Mode without signing in; the one-time code pairs it
                      to your account.
                    </p>
                  )}
                </div>
              </div>
            ) : expired ? (
              <div className="pair-error" role="status">
                <p>This code expired.</p>
                <button
                  className="btn primary"
                  type="button"
                  disabled={busy}
                  onClick={onRetry}
                >
                  Get a new code
                </button>
              </div>
            ) : error ? (
              <div className="pair-error" role="alert">
                <p>
                  <strong>Couldn't prepare pairing code</strong>
                </p>
                <p>{error}</p>
                <div className="pair-modalfoot">
                  <button className="btn secondary" onClick={onDismiss}>
                    Cancel
                  </button>
                  <button className="btn primary" onClick={onRetry}>
                    Try again
                  </button>
                </div>
              </div>
            ) : (
              <div className="pair-loading" aria-busy={busy}>
                <p>Preparing...</p>
              </div>
            )}

            {!error && (
              <div className="pair-modalfoot">
                <button className="btn secondary" onClick={onDismiss}>
                  Cancel
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </ModalDialog>
  );
}
