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

export function AppDownloads({
  onOpenWeb,
  variant,
}: {
  onOpenWeb?: () => void;
  variant: 'landing' | 'app';
}) {
  const [manifest, setManifest] = useState<DownloadsManifest | null>(null);
  const [visitor] = useState(() => detectPlatform());
  const pwa = usePwaInstall();
  useEffect(() => {
    void loadDownloads().then(setManifest);
  }, []);

  const options = appOptions(manifest).filter(
    // Inside the app, "any browser" is where you already are.
    (option) => variant === 'landing' || option.id !== 'browser',
  );
  const { others, primary } = splitForVisitor(options, visitor);
  const loading = manifest === null;

  const [verify, setVerify] = useState(false);
  const rows = [primary, ...others];
  const files = rows
    .flatMap((row) => [row.file, row.alternate])
    .filter((file): file is NonNullable<AppOption['file']> => !!file);
  return (
    <div className={`app-downloads app-downloads-${variant}`}>
      {files.length > 0 && (
        <button
          className="btn secondary"
          type="button"
          onClick={() => setVerify(true)}
        >
          Verify downloads
        </button>
      )}
      <ul>
        {rows.map((option) => {
          const current =
            option === primary &&
            (option.id === visitor || option.id === 'browser');
          return (
            <li className="app-downloads-row" key={option.id}>
              <Icon name={option.icon} />
              <div className="app-downloads-row-copy">
                <b>{option.title}</b>
                {current && (
                  <span className="app-downloads-tag">This device</span>
                )}
                {option.file && (
                  <span>
                    {option.version && `Version ${option.version} · `}
                    {KIND_LABEL[option.file.kind]} ·{' '}
                    {formatSize(option.file.bytes)}
                    {option.alternate &&
                      ` · .deb · ${formatSize(option.alternate.bytes)}`}
                  </span>
                )}
                {option.steps && (
                  <ol>
                    {option.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                )}
                {option.id === 'browser' && <span>{option.summary}</span>}
                {loading && !option.steps && option.id !== 'browser' ? (
                  <span>Checking·</span>
                ) : (
                  option.note && <p>{option.note}</p>
                )}
              </div>
              <div className="app-downloads-actions">
                {[option.file, option.alternate].map(
                  (file) =>
                    file && (
                      <a
                        key={file.file}
                        className={`btn ${current && file === option.file ? 'primary' : 'secondary'}`}
                        download
                        href={downloadUrl(file)}
                        aria-label={
                          option.id === 'linux'
                            ? `Download ${KIND_LABEL[file.kind]}`
                            : `Download for ${option.title}`
                        }
                      >
                        {option.id === 'linux'
                          ? KIND_LABEL[file.kind]
                          : file.kind === 'apk'
                            ? 'Download APK'
                            : 'Download'}
                      </a>
                    ),
                )}
                {option.id === 'browser' && onOpenWeb && (
                  <button
                    className={`btn ${current ? 'primary' : 'secondary'}`}
                    type="button"
                    onClick={onOpenWeb}
                  >
                    {current ? 'Open Beacon' : 'Open'}
                  </button>
                )}
                {option === primary && variant === 'app' && pwa.available && (
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={pwa.install}
                  >
                    Install from this browser
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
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
