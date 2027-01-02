import { useEffect, useState } from 'react';

import { request } from './api';
import { ModalDialog } from './ModalDialog';
import { Icon } from './Icon';
import { SetupHealthCheck } from './SetupHealthCheck';
import { connectionGuidance, interpretDiagnostics } from './diagnostic-report';
import './Diagnostics.css';

export function Diagnostics() {
  const [diagnostics, setDiagnostics] = useState<ReturnType<
    typeof interpretDiagnostics
  > | null>(null);
  const [error, setError] = useState(false);
  const [requestRevision, setRequestRevision] = useState(0);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);
  const [copyStatus, setCopyStatus] = useState<'copied' | 'failed' | null>(
    null,
  );
  const [viewing, setViewing] = useState(false);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    void request<unknown>('/api/diagnostics', {
      signal: controller.signal,
    })
      .then((result) => {
        if (active) {
          const at = new Date();
          setDiagnostics(interpretDiagnostics(result, at));
          setCheckedAt(at);
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [requestRevision]);

  function retry() {
    setError(false);
    setDiagnostics(null);
    setCheckedAt(null);
    setCopyStatus(null);
    setRequestRevision((revision) => revision + 1);
  }

  const camerasUnavailable = diagnostics?.unavailable?.includes('cameras');
  const devicesUnavailable = diagnostics?.unavailable?.includes('devices');
  const report = diagnostics ? JSON.stringify(diagnostics, null, 2) : '';

  async function copyReport() {
    setCopyStatus(null);
    setCopying(true);
    try {
      await navigator.clipboard.writeText(report);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('failed');
    } finally {
      setCopying(false);
    }
  }

  const copyAction = (
    <>
      {' '}
      <button
        type="button"
        className="secondary"
        disabled={copying}
        onClick={() => void copyReport()}
      >
        {copying ? 'Copying…' : 'Copy report'}
      </button>
      {copyStatus && (
        <p role="status">
          {copyStatus === 'copied'
            ? 'Report copied. Review it before sharing.'
            : viewing
              ? 'Copy is unavailable. Select the report text below and copy it manually.'
              : 'Copy is unavailable. Choose View report to select the text and copy it manually.'}
        </p>
      )}
    </>
  );
  return (
    <div className="view-body">
      <div className="diagnostics-view">
        <header className="diagnostics-header">
          <h2>Connection details</h2>
          <p>See which devices are reaching Beacon and what to check next.</p>
        </header>

        {error ? (
          <p role="alert">
            Diagnostics could not be loaded.{' '}
            <button type="button" className="secondary" onClick={retry}>
              Retry
            </button>
          </p>
        ) : !diagnostics ? (
          <p>Loading sanitized connection diagnostics...</p>
        ) : (
          <>
            <div className="diagnostics-actions">
              <p>
                Checked at {checkedAt?.toLocaleTimeString()}.{' '}
                {diagnostics.scope}
              </p>
              <button
                type="button"
                className="secondary"
                disabled={copying}
                onClick={retry}
              >
                Refresh status
              </button>
            </div>
            {(camerasUnavailable || devicesUnavailable) && (
              <p role="alert" className="diagnostic-partial">
                Some diagnostics could not be loaded.
              </p>
            )}
            <section className="diagnostic-section">
              <h3>Devices</h3>
              <ul className="diagnostic-list">
                {devicesUnavailable ? (
                  <li className="text-muted">
                    Device diagnostics unavailable.
                  </li>
                ) : diagnostics.devices.length === 0 ? (
                  <li className="text-muted">No devices connected.</li>
                ) : (
                  diagnostics.devices.map((device, index) => (
                    <li key={device.device}>
                      <strong>
                        Device {index + 1} · {device.platform}
                      </strong>
                      <span>Reported status: {device.connection}</span>
                      <span>{device.heartbeat}</span>
                      <p className="diagnostic-guidance">
                        {connectionGuidance(
                          device.connection,
                          device.heartbeat,
                        )}
                      </p>
                    </li>
                  ))
                )}
              </ul>
            </section>

            <section className="diagnostic-section">
              <h3>Cameras</h3>
              <ul className="diagnostic-list">
                {camerasUnavailable ? (
                  <li className="text-muted">
                    Camera diagnostics unavailable.
                  </li>
                ) : diagnostics.cameras.length === 0 ? (
                  <li className="text-muted">No cameras paired.</li>
                ) : (
                  diagnostics.cameras.map((camera, index) => (
                    <li key={camera.camera}>
                      <strong>
                        Camera {index + 1} · {camera.facing}
                      </strong>
                      <span>Reported status: {camera.availability}</span>
                      <span>
                        Viewer sessions: {camera.viewers ?? 'unknown'}
                      </span>
                    </li>
                  ))
                )}
              </ul>
            </section>
            <section className="diagnostic-section diagnostics-report">
              <h3>Report for troubleshooting</h3>
              <p>
                Preview a report with connection states and counts. Device
                names, identifiers, credentials, raw connection data, and
                precise heartbeat times are omitted. Nothing is uploaded.
              </p>
              <div className="report-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setViewing(true)}
                >
                  View report
                </button>
                {!viewing && copyAction}
              </div>
              {viewing && (
                <ModalDialog
                  labelledBy="report-title"
                  onDismiss={() => setViewing(false)}
                >
                  <div className="security-activity-dialog report-reader">
                    <h2 id="report-title">Troubleshooting report</h2>
                    <div className="report-actions">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setViewing(false)}
                      >
                        Close
                      </button>
                      {copyAction}
                    </div>
                    <pre
                      tabIndex={0}
                      aria-label="Report contents"
                      className="security-activity-body"
                    >
                      {report}
                    </pre>
                  </div>
                </ModalDialog>
              )}
            </section>
          </>
        )}

        <SetupHealthCheck key={requestRevision} />
        <div className="diagnostics-notice">
          <Icon name="shield" />
          <p>
            Device and camera numbers apply only to this snapshot. They do not
            link a camera to a device.
          </p>
        </div>
      </div>
    </div>
  );
}
