import { pendingScan } from './claim-intent';
import { AccountClaim } from './ReversePairing';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';

import { androidApp } from './android-shell';
import { request } from './api';
import { browserCameraSetupLink, pairingLink } from './app-navigation';
import { ComputerSetupPanel } from './ComputerCameraSetupDialog';
import { desktopBridge } from './desktop-shell';
import {
  detectPlatform,
  downloadUrl,
  type DownloadsManifest,
  loadDownloads,
  primaryDownload,
} from './downloads';
import { Icon, type IconName } from './Icon';
import { useAndroidApp } from './use-android-app';
import { usePairingCode } from './use-pairing-code';
import './AddDevicePage.css';

function chooseRadio(event: React.KeyboardEvent<HTMLDivElement>) {
  const radios = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>(
      'button[role="radio"]:not(:disabled)',
    ),
  );
  const index = radios.indexOf(event.target as HTMLButtonElement);
  if (index < 0 || !radios.length) return;
  let next: number;
  switch (event.key) {
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = radios.length - 1;
      break;
    case 'ArrowUp':
    case 'ArrowLeft':
      next = (index + radios.length - 1) % radios.length;
      break;
    case 'ArrowDown':
    case 'ArrowRight':
      next = (index + 1) % radios.length;
      break;
    default:
      return;
  }
  event.preventDefault();
  const button = radios[next];
  button?.focus();
  button?.click();
}

type Kind = 'this' | 'mobile' | 'computer';

const KINDS: Array<{
  description: string;
  icon: IconName;
  id: Kind;
  title: string;
}> = [
  {
    description: 'Choose a camera on this device.',
    icon: 'browser',
    id: 'this',
    title: 'Use this device',
  },
  {
    description: 'Show a code for another mobile device.',
    icon: 'phone',
    id: 'mobile',
    title: 'Phone or tablet',
  },
  {
    description: 'Set up a Windows, Mac or Linux camera.',
    icon: 'browser',
    id: 'computer',
    title: 'Computer',
  },
];

/**
 * Add a device (ADR 0117). One question first, "which device will be the camera?", then the steps for
 * that device on the same page. A computer, a phone and the device in your hands are all just devices;
 * only the steps differ.
 */
export function AddDevicePage({
  onBack,
  onUseBrowser,
}: {
  onBack: () => void;
  onUseBrowser: () => void;
}) {
  const [compact, setCompact] = useState(
    () => window.matchMedia?.('(max-width: 700px)').matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 700px)');
    if (!media) return;
    const resize = () => setCompact(media.matches);
    media.addEventListener?.('change', resize);
    return () => media.removeEventListener?.('change', resize);
  }, []);
  const [enteringCode, setEnteringCode] = useState(
    () =>
      !!pendingScan() ||
      /^#beacon-claim-v1=[A-Z0-9]{10}$/.test(window.location.hash),
  );
  const [kind, setKind] = useState<Kind | null>(null);
  const [manifest, setManifest] = useState<DownloadsManifest | null>(null);
  useEffect(() => {
    void loadDownloads().then(setManifest);
  }, []);

  return (
    <div className={`add-device-page${kind ? ' has-choice' : ''}`}>
      <button
        className="add-device-back"
        onClick={
          kind
            ? () => {
                const returnTo = document.querySelector<HTMLButtonElement>(
                  '.add-device-kind.is-selected',
                );
                setKind(null);
                returnTo?.focus();
              }
            : onBack
        }
        type="button"
      >
        &larr; {kind ? 'Change device' : 'Back to Home'}
      </button>

      <div className="add-device-intro">
        <h1>Add a device</h1>
        {!kind && (
          <p>
            {enteringCode
              ? 'Enter the camera code and choose a name.'
              : 'Which device will be the camera?'}
          </p>
        )}
      </div>

      {!kind && (
        <AccountClaim
          onOpenChange={(open) => {
            if (open) setKind(null);
            setEnteringCode(open);
          }}
        />
      )}
      {!enteringCode && (
        <>
          <div
            aria-label="Which device will be the camera?"
            className="add-device-kinds"
            role="radiogroup"
            onKeyDown={chooseRadio}
          >
            {KINDS.map((option) => (
              <button
                disabled={compact && !!kind && kind !== option.id}
                aria-checked={kind === option.id}
                tabIndex={(kind ?? KINDS[0]!.id) === option.id ? 0 : -1}
                className={`add-device-kind${kind === option.id ? ' is-selected' : ''}`}
                key={option.id}
                onClick={() => setKind(option.id)}
                role="radio"
                type="button"
              >
                <span className="add-device-ico">
                  <Icon name={option.icon} />
                </span>
                <span className="add-device-kind-copy">
                  <b>{option.title}</b>
                  <span>{option.description}</span>
                </span>
              </button>
            ))}
          </div>

          <div aria-live="polite" className="add-device-panel-region">
            {kind === 'this' && (
              <ThisDevicePanel
                manifest={manifest}
                onUseBrowser={onUseBrowser}
              />
            )}
            {kind === 'mobile' && <MobilePanel manifest={manifest} />}
            {kind === 'computer' && (
              <section className="add-device-panel" aria-label="Computer">
                <ComputerSetupPanel embedded onClose={() => setKind(null)} />
              </section>
            )}
          </div>
        </>
      )}
      <p className="add-device-note">
        <Icon name="alert" /> Only connect or use devices you own or are
        authorized to access.
      </p>
    </div>
  );
}

function ThisDevicePanel({
  manifest,
  onUseBrowser,
}: {
  manifest: DownloadsManifest | null;
  onUseBrowser: () => void;
}) {
  const platform = detectPlatform();
  const inDesktopApp = desktopBridge() !== null;
  const { camera: phoneCamera, inApp: inAndroidApp } = useAndroidApp();
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');

  /** In the Android app the camera is native: make a one-time code with this signed-in session and hand it over. */
  async function startPhoneCamera() {
    setStartError('');
    setStarting(true);
    try {
      if (phoneCamera?.paired) {
        await androidApp.openCameraScreen();
      } else {
        const { code } = await request<{ code: string }>('/api/pairing-codes', {
          body: '{}',
          method: 'POST',
        });
        await androidApp.startCamera(code);
      }
    } catch {
      setStartError('The camera could not be started. Try again.');
    } finally {
      setStarting(false);
    }
  }
  const computer =
    platform === 'windows' || platform === 'macos' || platform === 'linux'
      ? platform
      : null;
  const installer = computer ? primaryDownload(manifest, computer) : null;
  const android = manifest?.files.find((file) => file.platform === 'android');
  return (
    <section className="add-device-panel" aria-label="This device">
      <h2>Use this device as a camera</h2>
      <p>
        {inAndroidApp
          ? 'Beacon uses this phone’s camera, keeps it ready with the screen off, and shows a clear indicator whenever it is on.'
          : 'Keep this tab open. A visible indicator shows when the camera is on.'}
      </p>
      <div className="add-device-actions">
        <button
          className="btn primary"
          disabled={starting}
          onClick={inAndroidApp ? () => void startPhoneCamera() : onUseBrowser}
          type="button"
        >
          {inAndroidApp && phoneCamera?.paired
            ? 'Open the camera'
            : 'Start the camera'}
        </button>
      </div>
      {startError && (
        <p className="add-device-error" role="alert">
          {startError}
        </p>
      )}
      {!inDesktopApp && !inAndroidApp && installer && (
        <div className="add-device-aside">
          <h3>Want it to keep running?</h3>
          <p>
            A browser tab has to stay open. The Beacon app runs in the
            background, starts with this computer and wakes when someone views
            the camera.
          </p>
          <a className="btn secondary" download href={downloadUrl(installer)}>
            <Icon name="download" /> Get Beacon for{' '}
            {computer === 'windows'
              ? 'Windows'
              : computer === 'macos'
                ? 'Mac'
                : 'Linux'}
          </a>
        </div>
      )}
      {platform === 'android' && !inAndroidApp && android && (
        <div className="add-device-aside">
          <h3>Want it to keep running?</h3>
          <p>Use the app for standby with the screen off.</p>
          <a className="btn secondary" download href={downloadUrl(android)}>
            <Icon name="download" /> Get Beacon for Android
          </a>
        </div>
      )}
    </section>
  );
}

type MobileKind = 'android' | 'ios';

function MobilePanel({ manifest }: { manifest: DownloadsManifest | null }) {
  const [mobile, setMobile] = useState<MobileKind>(() =>
    detectPlatform() === 'ios' ? 'ios' : 'android',
  );
  const pairing = usePairingCode();
  const android = manifest?.files.find((file) => file.platform === 'android');
  const [copied, setCopied] = useState(false);
  const [installing, setInstalling] = useState(false);
  const link =
    mobile === 'android'
      ? pairing.code && pairingLink(pairing.code)
      : pairing.code && browserCameraSetupLink(pairing.code);

  const code =
    pairing.code && !pairing.expired && pairing.error ? (
      <div role="alert">
        {pairing.error}
        <button
          type="button"
          className="btn secondary"
          disabled={pairing.busy}
          onClick={() => void pairing.cancel()}
        >
          Retry cancellation
        </button>
      </div>
    ) : pairing.error && !pairing.expired ? (
      <p className="add-device-error" role="alert">
        {pairing.error}{' '}
        <button
          className="btn secondary"
          onClick={pairing.create}
          type="button"
        >
          Try again
        </button>
      </p>
    ) : pairing.expired ? (
      <p className="add-device-expired" role="status">
        This code expired. Codes last 10 minutes for your security.{' '}
        <button className="btn primary" onClick={pairing.create} type="button">
          Get a new code
        </button>
      </p>
    ) : pairing.code ? (
      <div className="add-device-code">
        <QRCodeSVG
          aria-label="Beacon pairing QR code"
          bgColor="#ffffff"
          fgColor="#101820"
          level="M"
          marginSize={0}
          size={148}
          title="Scan with the camera device"
          value={link}
        />
        <div>
          <span className="add-device-code-label">One-time code</span>
          <button
            type="button"
            className="btn secondary"
            disabled={pairing.busy}
            onClick={() => {
              setCopied(false);
              void pairing.cancel();
            }}
          >
            Cancel code
          </button>
          <b className="add-device-code-value">{pairing.code}</b>
          <span className="add-device-code-expiry">
            Expires in {pairing.remaining}
          </span>
          <button
            className="btn secondary"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(link)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
            type="button"
          >
            {copied ? 'Link copied' : 'Copy link'}
          </button>
        </div>
      </div>
    ) : (
      <button
        type="button"
        className="btn primary"
        disabled={pairing.busy}
        onClick={() => {
          setCopied(false);
          pairing.create();
        }}
      >
        {pairing.busy ? 'Preparing code…' : 'Show pairing code'}
      </button>
    );

  return (
    <section className="add-device-panel" aria-label="Phone or tablet">
      <div
        aria-label="Phone or tablet type"
        className="add-device-segments"
        role="radiogroup"
        onKeyDown={chooseRadio}
      >
        {(
          [
            ['android', 'Android phone or tablet'],
            ['ios', 'iPhone or iPad'],
          ] as const
        ).map(([id, label]) => (
          <button
            disabled={
              pairing.busy ||
              (!!pairing.code && !pairing.expired && mobile !== id)
            }
            aria-checked={mobile === id}
            tabIndex={mobile === id ? 0 : -1}
            className={mobile === id ? 'is-selected' : ''}
            key={id}
            onClick={() => {
              setInstalling(false);
              setMobile(id);
              setCopied(false);
            }}
            role="radio"
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {mobile === 'android' &&
      installing &&
      (!pairing.code || pairing.expired) ? (
        <>
          {android ? (
            <div className="add-device-install">
              <QRCodeSVG
                aria-label="Android download QR code"
                bgColor="#ffffff"
                fgColor="#101820"
                level="M"
                marginSize={0}
                size={96}
                value={new URL(
                  downloadUrl(android),
                  window.location.origin,
                ).toString()}
              />
              <div>
                <a
                  className="btn secondary"
                  download
                  href={downloadUrl(android)}
                >
                  <Icon name="download" /> Download for Android
                </a>
                <p>
                  Scan with your phone. Allow installation only for this file.
                </p>
              </div>
            </div>
          ) : (
            <p>The Android app isn’t published on this server yet.</p>
          )}
          <button
            className="btn secondary"
            type="button"
            onClick={() => setInstalling(false)}
          >
            Back to pairing
          </button>
        </>
      ) : (
        <>
          {mobile === 'android' ? (
            <p>
              In Beacon, choose <b>Set up this device as a camera</b>, then scan
              or enter the code.
            </p>
          ) : (
            <p>
              Scan with the iPhone or iPad to open Camera Mode in Safari. For
              live viewing, keep the device plugged in with Safari visible and
              the screen on.
            </p>
          )}
          {code}
          {mobile === 'android' && (!pairing.code || pairing.expired) && (
            <button
              className="btn secondary"
              type="button"
              disabled={pairing.busy}
              onClick={() => setInstalling(true)}
            >
              Get the Android app
            </button>
          )}
        </>
      )}
    </section>
  );
}
