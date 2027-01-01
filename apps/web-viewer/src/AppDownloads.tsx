import { useEffect, useId, useState } from 'react';

import { type AppOption, appOptions, formatSize } from './app-downloads';
import {
  detectPlatform,
  downloadUrl,
  type DownloadsManifest,
  loadDownloads,
} from './downloads';
import { Icon } from './Icon';
import { ModalDialog } from './ModalDialog';
import { usePwaInstall } from './pwa-install';
import './AppDownloads.css';

const KIND_LABEL: Record<string, string> = {
  apk: 'Android app',
  appimage: 'AppImage',
  deb: '.deb package',
  dmg: 'disk image',
  installer: 'installer',
};

function Checksum({ file }: { file: NonNullable<AppOption['file']> }) {
  const [status, setStatus] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(file.sha256);
      setStatus('Copied');
    } catch {
      setStatus('Select the checksum and copy it manually.');
    }
  }
  return (
    <section>
      <strong>{file.file}</strong>
      <code className="app-downloads-hash">{file.sha256}</code>
      <button
        type="button"
        className="btn secondary"
        aria-label={`Copy SHA-256 for ${file.file}`}
        onClick={() => void copy()}
      >
        Copy
      </button>
      <span role="status">{status}</span>
    </section>
  );
}

const installHelp: Partial<Record<AppOption['id'], string[]>> = {
  android: [
    'Download the APK, then open it from your browser or Downloads.',
    'If Android requests permission to install from this browser, enable it for the installation and switch it off afterward.',
    'Download the next APK here to update Beacon.',
  ],
  windows: [
    'Choose the installer for your processor. Settings > System > About lists your system type.',
    'This installer is not code-signed. Check its SHA-256 against the published checksum and use the web app if unsure.',
  ],
  macos: [
    'Choose Apple silicon for an Apple M-series chip, or Intel for an Intel processor. Apple menu > About This Mac shows the chip.',
    'This disk image is not notarized by Apple. Verify the checksum before opening; use the web app if unsure.',
  ],
  linux: [
    'Choose AppImage for a portable installation, or .deb for Debian and Ubuntu.',
    'Verify the checksum before opening the package.',
  ],
};

function fileLabel(option: AppOption, file: NonNullable<AppOption['file']>) {
  if (option.id === 'macos')
    return file.arch === 'arm64' ? 'Apple silicon' : 'Intel';
  if (option.id === 'windows') return file.arch === 'arm64' ? 'ARM64' : 'x64';
  return KIND_LABEL[file.kind];
}

function platformLabel(option: AppOption) {
  if (option.id === 'ios') return 'iOS';
  if (option.id === 'macos') return 'macOS';
  return option.title;
}

function packageLabel(option: AppOption, file: NonNullable<AppOption['file']>) {
  if (option.id === 'android') return 'APK';
  if (option.id === 'windows') return `Windows ${fileLabel(option, file)}`;
  if (option.id === 'macos') return fileLabel(option, file);
  return fileLabel(option, file);
}

/** One platform at a time. A detected platform is a default, never a lock. */
export function AppDownloads({
  onOpenWeb,
  variant,
}: {
  onOpenWeb?: () => void;
  variant: 'landing' | 'app';
}) {
  const id = useId();
  const [visitor] = useState(() => detectPlatform());
  const [selected, setSelected] = useState<AppOption['id'] | ''>(() =>
    visitor === 'other' ? '' : visitor,
  );
  const [manifest, setManifest] = useState<
    DownloadsManifest | null | undefined
  >(undefined);
  const pwa = usePwaInstall();
  const [attempt, setAttempt] = useState(0);
  const [dialog, setDialog] = useState<'help' | 'verify' | null>(null);
  useEffect(() => {
    let active = true;
    void loadDownloads().then((result) => {
      if (active) setManifest(result);
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  const platformOrder = ['android', 'ios', 'windows', 'macos', 'linux'];
  const options = appOptions(manifest ?? null)
    .filter((option) => option.id !== 'browser')
    .sort((a, b) => platformOrder.indexOf(a.id) - platformOrder.indexOf(b.id));
  const option = options.find((entry) => entry.id === selected);
  const files = [option?.file, option?.alternate].filter(
    (file): file is NonNullable<AppOption['file']> => !!file,
  );
  const loading = manifest === undefined;
  const unavailable = manifest === null;
  const needsManifest = option && !option.steps;

  return (
    <div className={`app-downloads app-downloads-${variant}`}>
      {variant === 'app' && (
        <header className="app-downloads-heading">
          <img src="/icons/icon-192.png" alt="" width={60} height={60} />
          <h2>Download Beacon</h2>
          <p>Watch cameras or turn this device into one.</p>
        </header>
      )}
      <fieldset className="app-downloads-platforms">
        <legend className="app-downloads-sr-only">Platform</legend>
        {options.map((entry) => (
          <label className="app-downloads-platform" key={entry.id}>
            <input
              type="radio"
              name={`${id}-platform`}
              value={entry.id}
              checked={selected === entry.id}
              onChange={() => setSelected(entry.id)}
            />
            <span>{platformLabel(entry)}</span>
          </label>
        ))}
      </fieldset>

      {option && (
        <div className="app-downloads-selection" key={option.id}>
          {option.file && (
            <>
              <a
                className="btn primary app-downloads-primary"
                href={downloadUrl(option.file)}
                download
                aria-label={
                  option.alternate
                    ? `Download for ${platformLabel(option)} (${fileLabel(option, option.file)})`
                    : `Download for ${platformLabel(option)}`
                }
              >
                <Icon name="download" />
                <span>Download for {platformLabel(option)}</span>
              </a>
              <p className="app-downloads-meta">
                {option.version} · {packageLabel(option, option.file)} ·{' '}
                {formatSize(option.file.bytes)}
              </p>
            </>
          )}
          {option.steps && (
            <>
              <h3 className="app-downloads-ios-title">Native iOS app</h3>
              <p className="app-downloads-purpose">Coming soon</p>
              {onOpenWeb ? (
                <button
                  type="button"
                  className="btn primary app-downloads-primary"
                  onClick={onOpenWeb}
                >
                  <Icon name="browser" /> Open web app
                </button>
              ) : (
                <a className="btn primary app-downloads-primary" href="/">
                  <Icon name="browser" /> Open web app
                </a>
              )}
              <ol
                className="app-downloads-ios-steps"
                aria-label="Install the web app on iPhone or iPad"
              >
                {option.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </>
          )}
          {needsManifest && loading && (
            <p role="status">Checking availability.</p>
          )}
          {needsManifest && unavailable && (
            <div className="app-downloads-retry" role="status">
              <p>Couldn't check the latest download.</p>
              <button
                className="btn secondary"
                type="button"
                onClick={() => {
                  setManifest(undefined);
                  setAttempt((value) => value + 1);
                }}
              >
                Try again
              </button>
            </div>
          )}
          {needsManifest && !loading && !unavailable && !files.length && (
            <p role="status">{option.note}</p>
          )}
          {files.length > 0 && (
            <>
              {(option.id === 'windows' || option.id === 'macos') && (
                <p className="app-downloads-warning">
                  <strong>
                    {option.id === 'windows'
                      ? 'Unsigned installer.'
                      : 'Not notarized by Apple.'}
                  </strong>{' '}
                  Verify before opening.
                </p>
              )}
              {option.alternate && (
                <p className="app-downloads-alternate">
                  <a
                    href={downloadUrl(option.alternate)}
                    download
                    aria-label={`Download for ${platformLabel(option)} (${fileLabel(option, option.alternate)})`}
                  >
                    {fileLabel(option, option.alternate)} download
                  </a>{' '}
                  <span>· {formatSize(option.alternate.bytes)}</span>
                </p>
              )}
              <div className="app-downloads-support">
                {installHelp[option.id] && (
                  <button type="button" onClick={() => setDialog('help')}>
                    Installation help
                  </button>
                )}
                <button type="button" onClick={() => setDialog('verify')}>
                  Verify checksum
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {!option && (
        <p className="app-downloads-empty" role="status">
          Choose a platform above.
        </p>
      )}
      {variant === 'app' &&
        pwa.available &&
        selected !== 'ios' &&
        (selected === visitor || selected === '') && (
          <div className="app-downloads-web">
            <div>
              <h3>Web app</h3>
              <p>Add to your home screen.</p>
            </div>
            <button
              type="button"
              className="app-downloads-web-action"
              onClick={pwa.install}
            >
              Install web app <Icon name="chevronRight" />
            </button>
          </div>
        )}
      {variant === 'landing' && onOpenWeb && selected !== 'ios' && (
        <div className="app-downloads-web">
          <div>
            <h3>Use without installing</h3>
            <p>Open Beacon in your browser.</p>
          </div>
          <button
            type="button"
            className="app-downloads-web-action"
            onClick={onOpenWeb}
          >
            Open web app <Icon name="chevronRight" />
          </button>
        </div>
      )}

      {dialog && option && (
        <ModalDialog
          labelledBy={`${id}-dialog`}
          onDismiss={() => setDialog(null)}
        >
          <div className="security-activity-dialog">
            <div className="app-downloads-toolbar">
              <h2 id={`${id}-dialog`}>
                {dialog === 'verify'
                  ? 'Verify checksum'
                  : `Install on ${option.title}`}
              </h2>
              <button
                className="btn secondary"
                type="button"
                onClick={() => setDialog(null)}
              >
                Close
              </button>
            </div>
            <div className="security-activity-body" tabIndex={0}>
              {dialog === 'verify' ? (
                <>
                  <p>
                    Compare the SHA-256 of your downloaded file with the
                    matching filename below.
                  </p>
                  {files.map((file) => (
                    <Checksum key={file.file} file={file} />
                  ))}
                </>
              ) : (
                <ol className="app-downloads-help">
                  {installHelp[option.id]?.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
