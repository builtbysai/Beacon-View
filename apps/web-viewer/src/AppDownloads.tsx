import { useEffect, useState } from 'react';

import {
  type AppOption,
  appOptions,
  formatSize,
  splitForVisitor,
} from './app-downloads';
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

function DownloadRow({
  option,
  current,
  loading,
  unavailable,
  onOpenWeb,
}: {
  option: AppOption;
  current: boolean;
  loading: boolean;
  unavailable: boolean;
  onOpenWeb: (() => void) | undefined;
}) {
  const downloads = [option.file, option.alternate].filter(
    (file): file is NonNullable<AppOption['file']> => !!file,
  );
  const packageChoices = downloads.length > 1;
  const architectureChoices =
    !!option.alternate && (option.id === 'windows' || option.id === 'macos');
  const label = (file: NonNullable<AppOption['file']>) =>
    option.id === 'macos'
      ? file.arch === 'arm64'
        ? 'Apple silicon'
        : 'Intel'
      : option.id === 'windows'
        ? file.arch === 'arm64'
          ? 'ARM64'
          : 'x64'
        : KIND_LABEL[file.kind];
  return (
    <li
      className={`app-downloads-row${current ? ' app-downloads-current' : ''}`}
    >
      <div className="app-downloads-row-heading">
        <Icon name={option.icon} />
        <div>
          <h3>{option.title}</h3>
          {current && <span className="app-downloads-tag">This device</span>}
          {option.file && (
            <span className="app-downloads-meta">
              {option.version && `Version ${option.version} · `}
              {packageChoices
                ? KIND_LABEL[option.file.kind]
                : `${KIND_LABEL[option.file.kind]} · ${formatSize(option.file.bytes)}`}
            </span>
          )}
        </div>
      </div>
      {current && <p className="app-downloads-summary">{option.summary}</p>}
      <div className="app-downloads-actions">
        {downloads.map((file, index) => (
          <a
            key={file.file}
            className={`btn ${current && index === 0 && !architectureChoices ? 'primary' : 'secondary'}`}
            download
            href={downloadUrl(file)}
            aria-label={
              architectureChoices
                ? `Download for ${option.title} (${label(file)}, ${formatSize(file.bytes)})`
                : option.id === 'linux'
                  ? `Download ${KIND_LABEL[file.kind]}`
                  : `Download for ${option.title}`
            }
          >
            {packageChoices ? (
              <span className="app-downloads-package">
                <span>{label(file)}</span>
                <small>{formatSize(file.bytes)}</small>
              </span>
            ) : (
              <>
                <Icon name="download" />
                {option.id === 'linux'
                  ? KIND_LABEL[file.kind]
                  : file.kind === 'apk'
                    ? 'Download APK'
                    : 'Download'}
              </>
            )}
          </a>
        ))}
        {option.id === 'browser' && onOpenWeb && (
          <button
            className={`btn ${current ? 'primary' : 'secondary'}`}
            type="button"
            onClick={onOpenWeb}
          >
            {current ? 'Open Beacon' : 'Open'}
          </button>
        )}
      </div>
      <div className="app-downloads-notes">
        {option.steps && (
          <ol>
            {option.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
        {option.id === 'browser' && !current && <p>{option.summary}</p>}
        {loading && !option.steps && option.id !== 'browser' ? (
          <p>Checking availability…</p>
        ) : unavailable && !option.steps && option.id !== 'browser' ? (
          <p>Download status unavailable.</p>
        ) : (
          option.note && <p>{option.note}</p>
        )}
      </div>
    </li>
  );
}

export function AppDownloads({
  onOpenWeb,
  variant,
}: {
  onOpenWeb?: () => void;
  variant: 'landing' | 'app';
}) {
  const [manifest, setManifest] = useState<
    DownloadsManifest | null | undefined
  >(undefined);
  const [visitor] = useState(() => detectPlatform());
  const pwa = usePwaInstall();
  const [attempt, setAttempt] = useState(0);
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
  const { others, primary } = splitForVisitor(options, visitor);
  const matched = primary.id === visitor || primary.id === 'browser';
  const ordered = matched ? others : options;
  const loading = manifest === undefined;
  const unavailable = manifest === null;

  const [verify, setVerify] = useState(false);
  const files = options
    .flatMap((row) => [row.file, row.alternate])
    .filter((file): file is NonNullable<AppOption['file']> => !!file);
  return (
    <div className={`app-downloads app-downloads-${variant}`}>
      {variant === 'app' && <h2 className="app-downloads-title">Downloads</h2>}
      {unavailable && (
        <div className="app-downloads-retry" role="status">
          <p>Couldn't check the latest downloads.</p>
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
      {matched && (
        <ul className="app-downloads-feature">
          <DownloadRow
            option={primary}
            current
            loading={loading}
            unavailable={unavailable}
            onOpenWeb={onOpenWeb}
          />
        </ul>
      )}
      {variant === 'app' && pwa.available && (
        <div className="app-downloads-web">
          <div>
            <h3>Web app</h3>
            <p>
              Add Beacon to your home screen without downloading an installer.
            </p>
          </div>
          <button type="button" className="btn secondary" onClick={pwa.install}>
            Install web app
          </button>
        </div>
      )}
      <h2 className="app-downloads-list-title">
        {matched ? 'Other devices' : 'Choose your device'}
      </h2>
      <ul className="app-downloads-list">
        {ordered.map((option) => (
          <DownloadRow
            key={option.id}
            option={option}
            current={false}
            loading={loading}
            unavailable={unavailable}
            onOpenWeb={onOpenWeb}
          />
        ))}
      </ul>
      {files.length > 0 && (
        <button
          className="app-downloads-verify"
          type="button"
          onClick={() => setVerify(true)}
        >
          <Icon name="shield" />
          Verify downloads
        </button>
      )}
      {verify && (
        <ModalDialog
          labelledBy="verify-title"
          onDismiss={() => setVerify(false)}
        >
          <div className="security-activity-dialog">
            <div className="app-downloads-toolbar">
              <h2 id="verify-title">Verify downloads</h2>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setVerify(false)}
              >
                Close
              </button>
            </div>
            <div className="security-activity-body" tabIndex={0}>
              <p>
                Compare the SHA-256 checksum of your downloaded file with the
                matching filename below.
              </p>
              {files.map((file) => (
                <Checksum key={file.file} file={file} />
              ))}
            </div>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
