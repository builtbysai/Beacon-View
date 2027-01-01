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
    visitor === 'other' ? (variant === 'landing' ? 'browser' : '') : visitor,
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

  const options = appOptions(manifest ?? null).filter(
    (option) => variant === 'landing' || option.id !== 'browser',
  );
  const option = options.find((entry) => entry.id === selected);
  const files = [option?.file, option?.alternate].filter(
    (file): file is NonNullable<AppOption['file']> => !!file,
  );
  const multiple = files.length > 1;
  const loading = manifest === undefined;
  const unavailable = manifest === null;
  const needsManifest = option && option.id !== 'browser' && !option.steps;

  return (
    <div className={`app-downloads app-downloads-${variant}`}>
      {variant === 'app' && <h2 className="app-downloads-title">Downloads</h2>}
      <div className="app-downloads-platform-field">
        <label htmlFor={`${id}-platform`}>Platform</label>
        <select
          id={`${id}-platform`}
          value={selected}
          onChange={(event) => {
            const next = options.find(
              (entry) => entry.id === event.target.value,
            );
            if (next) setSelected(next.id);
          }}
        >
          <option value="" disabled>
            Choose a platform
          </option>
          {options.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.title}
              {entry.id === visitor ? ' (this device)' : ''}
            </option>
          ))}
        </select>
      </div>

      {option && (
        <div className="app-downloads-selection" key={option.id}>
          {option.file && (
            <p className="app-downloads-meta">
              {option.version && `Version ${option.version}`}
              {!multiple && ` · ${formatSize(option.file.bytes)}`}
            </p>
          )}
          {option.id === 'android' && (
            <p className="app-downloads-purpose">
              Watch cameras or turn this device into one.
            </p>
          )}
          {option.id === 'ios' && (
            <p className="app-downloads-purpose">
              Install from Safari. No separate app download.
            </p>
          )}
          {option.id === 'browser' && (
            <p className="app-downloads-purpose">
              Watch or use a camera in your browser. No installation needed.
            </p>
          )}

          {files.length > 0 && (
            <div className="app-downloads-actions">
              {files.map((file) => (
                <a
                  key={file.file}
                  className={`btn ${multiple ? 'secondary' : 'primary'}`}
                  href={downloadUrl(file)}
                  download
                  aria-label={
                    multiple
                      ? `Download for ${option.title} (${fileLabel(option, file)})`
                      : `Download for ${option.title}`
                  }
                >
                  <Icon name="download" />
                  <span>
                    {multiple ? fileLabel(option, file) : 'Download app'}
                  </span>
                  {multiple && <small>{formatSize(file.bytes)}</small>}
                </a>
              ))}
            </div>
          )}
          {option.steps && (
            <ol className="app-downloads-ios-steps">
              {option.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          )}
          {option.id === 'browser' && onOpenWeb && (
            <button
              className="btn primary app-downloads-open"
              type="button"
              onClick={onOpenWeb}
            >
              Open Beacon
            </button>
          )}
          {needsManifest && loading && (
            <p role="status">Checking availability…</p>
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
          {files.length > 0 &&
            (option.id === 'windows' || option.id === 'macos') && (
              <p className="app-downloads-warning">
                {option.id === 'windows'
                  ? 'Unsigned installer.'
                  : 'Not notarized by Apple.'}{' '}
                Verify before opening.
              </p>
            )}
          {files.length > 0 && (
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
          )}
        </div>
      )}

      {variant === 'app' &&
        pwa.available &&
        (selected === visitor || selected === '') && (
          <div className="app-downloads-web">
            <div>
              <h3>Web app</h3>
              <p>Add Beacon to your home screen.</p>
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
      {variant === 'landing' && selected !== 'browser' && onOpenWeb && (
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
