import { pendingScan } from './claim-intent';
import { AccountClaim } from './ReversePairing';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';

import { androidApp } from './android-shell';
import { request } from './api';
import { pairingLink } from './app-navigation';
import { ComputerSetupPanel } from './ComputerCameraSetupDialog';
import { desktopBridge } from './desktop-shell';
import {
  detectPlatform,
  downloadUrl,
  type DownloadsManifest,
  loadDownloads,
  primaryDownload,
} from './downloads';
import { Icon } from './Icon';
import { useAndroidApp } from './use-android-app';
import { usePairingCode } from './use-pairing-code';
import './AddDevicePage.css';

type Step = 'start' | 'another' | 'this' | 'computer';

function DeviceChoice({
  title,
  description,
  onClick,
}: {
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button className="add-device-choice" type="button" onClick={onClick}>
      <span className="add-device-choice-copy">
        <strong>{title}</strong>
        <span>{description}</span>
      </span>
      <span className="add-device-chevron" aria-hidden="true">
        ›
      </span>
    </button>
  );
}

/** One question about where the camera is, then one shared pairing flow. */
export function AddDevicePage({
  onBack,
  onUseBrowser,
}: {
  onBack: () => void;
  onUseBrowser: () => void;
}) {
  const [enteringCode, setEnteringCode] = useState(
    () =>
      !!pendingScan() ||
      /^#beacon-claim-v1=[A-Z0-9]{10}$/.test(window.location.hash),
  );
  const [showingCode, setShowingCode] = useState(false);
  const [step, setStep] = useState<Step>(() =>
    enteringCode ? 'another' : 'start',
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(step);
  const [manifest, setManifest] = useState<DownloadsManifest | null>(null);
  useEffect(() => {
    void loadDownloads().then(setManifest);
  }, []);
  useEffect(() => {
    if (previous.current !== step)
      heading.current?.focus({ preventScroll: true });
    previous.current = step;
  }, [step]);
  const title =
    step === 'start'
      ? 'Add a device'
      : step === 'another'
        ? enteringCode
          ? 'Connect a camera'
          : showingCode
            ? 'Pair another device'
            : 'Add another device'
        : step === 'this'
          ? 'Use this device'
          : 'Set up a computer';

  return (
    <div className="add-device-page">
      {!enteringCode && !showingCode && (
        <button
          className="add-device-back"
          onClick={() => {
            if (step === 'start') onBack();
            else setStep(step === 'computer' ? 'another' : 'start');
          }}
          type="button"
        >
          <span aria-hidden="true">←</span> {step === 'start' ? 'Home' : 'Back'}
        </button>
      )}
      <div className="add-device-intro">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {step === 'start' && <p>Which device will be the camera?</p>}
      </div>
      {step === 'start' && (
        <div
          className="add-device-choice-list"
          aria-label="Choose a camera device"
        >
          <DeviceChoice
            title="This device"
            description="Use the camera on this device."
            onClick={() => setStep('this')}
          />
          <DeviceChoice
            title="Another device"
            description="Pair a phone, tablet or computer."
            onClick={() => setStep('another')}
          />
        </div>
      )}
      {step === 'another' && (
        <div className="add-device-methods">
          {!enteringCode && (
            <ShowCodePanel
              onOpenChange={setShowingCode}
              onComputerSetup={() => setStep('computer')}
            />
          )}
          {!showingCode && <AccountClaim onOpenChange={setEnteringCode} />}
        </div>
      )}
      {step === 'this' && (
        <ThisDevicePanel manifest={manifest} onUseBrowser={onUseBrowser} />
      )}
      {step === 'computer' && (
        <section className="add-device-panel" aria-label="Computer">
          <ComputerSetupPanel embedded onClose={() => setStep('another')} />
        </section>
      )}
      {!enteringCode && !showingCode && (
        <p className="add-device-note">
          Only connect devices you own or are authorized to use.
        </p>
      )}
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
          <h3>Run in the background</h3>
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
          <h3>Run in the background</h3>
          <p>Use the app for standby with the screen off.</p>
          <a className="btn secondary" download href={downloadUrl(android)}>
            <Icon name="download" /> Get Beacon for Android
          </a>
        </div>
      )}
    </section>
  );
}

/** The same link works in the Android app or browser on any platform.
 * The receiving device can choose its app or browser, rather than forcing
 * the account owner to choose an OS first. */
function ShowCodePanel({
  onOpenChange,
  onComputerSetup,
}: {
  onOpenChange: (open: boolean) => void;
  onComputerSetup: () => void;
}) {
  const pairing = usePairingCode();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const link = pairing.code ? pairingLink(pairing.code) : '';
  function create() {
    setOpen(true);
    onOpenChange(true);
    setCopied(false);
    setCopyFailed(false);
    pairing.create();
  }
  async function cancel() {
    if (pairing.code && !(await pairing.cancel())) return;
    setOpen(false);
    onOpenChange(false);
  }
  if (!open)
    return (
      <section className="add-device-method">
        <button
          className="add-device-choice"
          type="button"
          aria-label="Show pairing code"
          aria-describedby="show-code-description"
          onClick={create}
        >
          <span className="add-device-choice-copy">
            <strong>Show pairing code</strong>
            <span id="show-code-description">
              Let the camera scan this screen.
            </span>
          </span>
          <span className="add-device-chevron" aria-hidden="true">
            ›
          </span>
        </button>
        <button
          className="add-device-text-action add-device-method-link"
          onClick={onComputerSetup}
          type="button"
        >
          Prepare a computer installer
        </button>
      </section>
    );
  return (
    <section
      className="add-device-panel add-device-code-panel"
      aria-label="Pairing code"
    >
      {pairing.busy && !pairing.code ? (
        <p role="status">Preparing code…</p>
      ) : pairing.code && !pairing.expired ? (
        <>
          <p>Scan on the camera device.</p>
          <div className="add-device-qr">
            <QRCodeSVG
              aria-label="Beacon pairing QR code"
              bgColor="#ffffff"
              fgColor="#101820"
              level="M"
              marginSize={4}
              size={176}
              title="Scan with the camera device"
              value={link}
            />
          </div>
          <b className="add-device-code-value">{pairing.code}</b>
          <span className="add-device-code-expiry">
            Expires in {pairing.remaining}
          </span>
          <button
            className="btn secondary"
            type="button"
            onClick={() =>
              void (async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                  setCopyFailed(false);
                } catch {
                  setCopied(false);
                  setCopyFailed(true);
                }
              })()
            }
          >
            {copied ? 'Link copied' : 'Copy setup link'}
          </button>
          {copyFailed && (
            <label className="add-device-copy-fallback">
              Copy this link
              <input
                aria-label="Setup link"
                readOnly
                value={link}
                onFocus={(event) => event.target.select()}
              />
            </label>
          )}
        </>
      ) : pairing.expired ? (
        <>
          <p role="status">This code expired.</p>
          <button className="btn primary" onClick={create} type="button">
            Get a new code
          </button>
        </>
      ) : (
        <button className="btn primary" onClick={create} type="button">
          Try again
        </button>
      )}
      {pairing.error && (
        <p className="add-device-error" role="alert">
          {pairing.error}
        </p>
      )}
      <button
        className="add-device-text-action"
        type="button"
        disabled={pairing.busy}
        onClick={() => void cancel()}
      >
        {pairing.code && !pairing.expired ? 'Cancel code' : 'Back to methods'}
      </button>
    </section>
  );
}
