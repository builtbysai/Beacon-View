import { useEffect, useState } from 'react';

import { Icon } from './Icon';
import { EditorialHeader } from './EditorialHeader';
import {
  detectPlatform,
  downloadUrl,
  loadDownloads,
  primaryDownload,
  type DownloadFile,
} from './downloads';
import './Trust.css';
import './PairLinkPage.css';

export function PairLinkPage() {
  const code = new URLSearchParams(window.location.search)
    .get('code')
    ?.toUpperCase();
  const validCode = code?.match(/^[A-HJ-NP-Z2-9]{10}$/)?.[0];
  const platform = detectPlatform();
  const supported =
    platform === 'android' ||
    platform === 'windows' ||
    platform === 'macos' ||
    platform === 'linux';
  const [download, setDownload] = useState<DownloadFile | null>(null);
  const [looking, setLooking] = useState(Boolean(validCode && supported));
  const [downloadError, setDownloadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [copyStatus, setCopyStatus] = useState('');
  useEffect(() => {
    if (!validCode || !supported) return;
    let active = true;
    void loadDownloads().then((manifest) => {
      if (!active) return;
      const file =
        platform === 'android'
          ? (manifest?.files.find((item) => item.platform === 'android') ??
            null)
          : primaryDownload(manifest, platform);
      setDownload(file);
      setDownloadError(!file);
      setLooking(false);
    });
    return () => {
      active = false;
    };
  }, [attempt, platform, supported, validCode]);

  async function copyCode() {
    if (!validCode) return;
    try {
      await navigator.clipboard.writeText(validCode);
      setCopyStatus('Copied.');
    } catch {
      setCopyStatus('Select the code to copy it.');
    }
  }
  return (
    <div className="public-editorial">
      <EditorialHeader />
      <main className="pair-link-shell">
        <section className="pair-link-panel" aria-labelledby="pair-link-title">
          <img
            className="ed-pair-icon"
            src="/icons/icon-192.png"
            alt=""
            width={64}
            height={64}
          />
          <h1 id="pair-link-title">
            {validCode
              ? 'Connect this device as a camera.'
              : 'That setup link is no longer available.'}
          </h1>
          {validCode ? (
            <>
              <p className="trust-lead">
                Open the Beacon app and enter the code, or continue in this
                browser. Camera access is requested during setup.
              </p>
              <div className="ed-code">
                <span>Pairing code</span>
                <div>
                  <p
                    className="pair-link-code"
                    aria-label={`Pairing code ${validCode}`}
                  >
                    {validCode}
                  </p>
                  <button type="button" onClick={() => void copyCode()}>
                    Copy
                  </button>
                </div>
                {copyStatus && <span role="status">{copyStatus}</span>}
              </div>
              <a
                className="btn primary w-full"
                href={`/camera-mode/setup?code=${validCode}`}
              >
                Continue in browser
              </a>
              {supported &&
                (download ? (
                  <a
                    className="btn secondary w-full"
                    href={downloadUrl(download)}
                    download
                  >
                    Download Beacon
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn secondary w-full"
                    disabled={looking}
                    onClick={() => {
                      setLooking(true);
                      setDownloadError(false);
                      setAttempt((value) => value + 1);
                    }}
                  >
                    {looking ? 'Checking availability…' : 'Retry app download'}
                  </button>
                ))}
              {downloadError && (
                <p role="status">
                  No app download is available for this device. Continue in your
                  browser.
                </p>
              )}
              {platform === 'ios' && (
                <p className="pair-link-note">
                  Keep Safari visible and the screen awake while using it as a
                  camera.
                </p>
              )}
              <p className="pair-link-note">
                Use this code only on a device you own or may set up. It expires
                in 10 minutes.
              </p>
            </>
          ) : (
            <p className="trust-lead">
              Ask the account owner to create a fresh setup link. Pairing links
              are short-lived for your household's security.
            </p>
          )}
          {!validCode && (
            <a className="pair-link-return" href="/">
              Return to Beacon
            </a>
          )}
        </section>
      </main>
    </div>
  );
}

/** Google sign-in for the desktop app finishes here, in the person's own
 * browser (ADR 0083). The page hands the one-time, PKCE-bound code to the
 * app through its link and removes it from the address bar. Browsers only
 * let a page close tabs that a script opened, so it says plainly that this
 * tab can be closed instead of leaving the person on Google's page. */
export function DesktopAuthReturnPage() {
  const [appLink] = useState(() => {
    const params = new URLSearchParams(window.location.hash.slice(1));
    const code = params.get('code');
    if (code && /^[A-Za-z0-9_-]{32,512}$/.test(code))
      return `beaconsecureview://auth/desktop?code=${encodeURIComponent(code)}`;
    if (params.get('status') === 'failed')
      return 'beaconsecureview://auth/desktop?status=failed';
    return null;
  });
  const [closeHint, setCloseHint] = useState(false);
  useEffect(() => {
    window.history.replaceState(null, '', window.location.pathname);
    if (appLink) window.location.href = appLink;
  }, [appLink]);
  const failed = appLink?.endsWith('status=failed') ?? false;

  return (
    <div className="public-editorial">
      <EditorialHeader />
      <main className="editorial-status-shell">
        <section className="trust-page" aria-labelledby="desktop-auth-title">
          <img
            className="ed-pair-icon"
            src="/icons/icon-192.png"
            alt=""
            width={64}
            height={64}
          />

          <h1 id="desktop-auth-title">
            {!appLink
              ? 'This sign-in link is no longer available.'
              : failed
                ? 'Sign-in didn’t finish.'
                : 'You’re signing in to the Beacon app.'}
          </h1>
          <p className="trust-lead">
            {!appLink
              ? 'Start Google sign-in again from the Beacon app if you still need to sign in.'
              : failed
                ? 'Return to the Beacon app and try again.'
                : 'Beacon is opening and finishing your sign-in. If your browser asks, choose Open Beacon.'}{' '}
            You can close this tab.
          </p>
          {appLink && !failed && (
            <a className="btn-primary w-full" href={appLink}>
              Open Beacon
            </a>
          )}
          <button
            className="btn-secondary w-full"
            onClick={() => {
              window.close();
              // window.close() is ignored for tabs the browser opened itself.
              setCloseHint(true);
            }}
            type="button"
          >
            Close this tab
          </button>
          {closeHint && (
            <p className="pair-link-note" role="status">
              Your browser keeps this tab open. Close it with Ctrl+W (⌘W on a
              Mac).
            </p>
          )}
        </section>
      </main>
    </div>
  );
}

export function PublicTrustPage({
  returnHref = '/',
  returnLabel = 'Return to Beacon',
}: {
  returnHref?: string;
  returnLabel?: string;
}) {
  return (
    <div className="public-editorial">
      <EditorialHeader returnHref={returnHref} returnLabel={returnLabel} />
      <main className="editorial-trust">
        <section className="ed-trust-hero" aria-labelledby="trust-title">
          <h1 id="trust-title">Trust &amp; privacy</h1>
          <p>Live video and audio are not stored by Beacon.</p>
          <div
            className="ed-media-route"
            aria-label="Camera, encrypted WebRTC, authorized viewer"
          >
            <div>
              <Icon name="phone" />
              <span>Camera</span>
            </div>
            <div className="ed-route-line">
              <span>
                <Icon name="lock" />
                Encrypted WebRTC
              </span>
            </div>
            <div>
              <Icon name="browser" />
              <span>Viewer</span>
            </div>
          </div>
          <nav aria-label="On this page" className="ed-trust-links">
            <a href="#details">Live and recorded media</a>
            <a href="#data">Account data</a>
            <a href="#faq">Access</a>
          </nav>
        </section>
        <section className="ed-trust-section" id="details">
          <div className="ed-section-wrap">
            <h2>When you view a camera.</h2>
            <div className="ed-facts">
              <div>
                <h3>Live viewing</h3>
                <p>
                  Video and audio are streamed using encrypted WebRTC. The
                  camera device indicates when its camera or microphone is
                  active.
                </p>
              </div>
              <div>
                <h3>Recorded clips</h3>
                <p>
                  When you enable clips, encrypted recordings and thumbnails are
                  saved in your Google Drive. Beacon can unlock them for
                  playback using valid Drive access and the playback key. Clips
                  are not end-to-end encrypted.
                </p>
              </div>
            </div>
          </div>
        </section>
        <section className="ed-trust-section ed-tinted" id="data">
          <div className="ed-section-wrap">
            <h2>What Beacon keeps.</h2>
            <div className="ed-facts">
              <div>
                <h3>Account and camera data</h3>
                <p>
                  Account settings, camera names and settings, motion-event
                  metadata such as timestamps without images, security activity,
                  and clip records and playback keys. Motion-event data follows
                  the configured retention period.
                </p>
              </div>
              <div>
                <h3>Beacon does not keep</h3>
                <p>
                  Live video or audio, clip files themselves, or facial
                  identities. Security settings show signed-in browsers and
                  camera access without displaying device fingerprints.
                </p>
              </div>
            </div>
            <a className="ed-link" href="/privacy">
              Read the privacy policy ›
            </a>
          </div>
        </section>
        <section className="ed-trust-section" id="faq">
          <div className="ed-section-wrap">
            <h2>Who can watch.</h2>
            <p className="ed-access-copy">
              Signed-in viewers with camera access, and people who have a valid
              guest link explicitly shared with them. Share guest links only
              with people you trust and revoke them when access is no longer
              needed.
            </p>
            <a className="ed-link" href="/contact">
              Contact Beacon about privacy or deletion ›
            </a>
          </div>
        </section>
      </main>
      <footer className="editorial-footer">
        <div>
          <span>
            Beacon View · Private alpha. Not for emergency or life-safety
            monitoring.
          </span>
          <nav aria-label="Footer">
            <a href="/privacy">Privacy policy</a>
            <a href="/terms">Terms</a>
            <a href="/contact">Contact</a>
            <a href={returnHref}>{returnLabel}</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
