import { type ComponentProps, useEffect, useState } from 'react';

import { CameraFlipButton } from './CameraFlipButton';
import { CameraTile } from './CameraTile';
import { deviceGuidance } from './device-guidance';
import {
  capabilitySummary,
  deviceHealth,
  relativeLastSeen,
} from './device-presentation';
import type { Camera, Device } from './domain';
import { Icon } from './Icon';
import { InlineRename } from './InlineRename';
import { CameraUseCasePanel } from './CameraUseCasePanel';
import { MotionSettingsPanel } from './MotionSettingsPanel';
import { deviceKindLabel } from './naming';
import './CameraSettingsSheet.css';

export function CameraSettings({
  cameras,
  device,
  error,
  onBack,
  onLive,
  onDelete,
  onLeave,
  onPrivacy,
  onRename,
  onCameraRename,
  onCameraDelete,
  onCameraLeave,
  onSwitchSource,
  onReconnect,
  canManageSettings,
  driveState,
}: {
  cameras: Camera[];
  device: Device | undefined;
  error?: string;
  onBack: () => void;
  onLive: (camera: Camera) => void;
  onDelete: (device: Device) => void;
  onLeave?: (device: Device) => void;
  onPrivacy: (device: Device) => void;
  onRename: (device: Device, name: string) => void;
  onCameraRename: (camera: Camera, name: string) => void;
  onCameraDelete: (camera: Camera) => void;
  onCameraLeave?: (camera: Camera) => void;
  onSwitchSource: (camera: Camera) => void;
  onReconnect?: (device: Device) => void;
  canManageSettings: boolean;
  driveState?: ComponentProps<typeof MotionSettingsPanel>['driveState'];
}) {
  // Bumped when a use-case preset changes motion settings, so the motion
  // panel reloads what the server now has.
  const [motionRevision, setMotionRevision] = useState(0);
  const [renamingDevice, setRenamingDevice] = useState(false);

  const [tick, refreshTime] = useState(0);
  useEffect(() => {
    const now = Date.now();
    let delay = Infinity;
    for (const timestamp of [device?.lastSeenAt, device?.healthReportedAt]) {
      if (!timestamp) continue;
      const age = now - Date.parse(timestamp);
      if (!Number.isFinite(age) || age < 0 || age >= 86_400_000) continue;
      // Once the label changes to hours, avoid minute-by-minute renders.
      const unit = age < 3_600_000 ? 60_000 : 3_600_000;
      delay = Math.min(delay, unit - (age % unit));
    }
    if (!Number.isFinite(delay)) return;
    const timer = window.setTimeout(() => refreshTime(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [device?.lastSeenAt, device?.healthReportedAt, tick]);

  if (!device) {
    return (
      <div className="camera-settings-missing">
        <h3 id="camera-settings-title">Camera not found</h3>
        <p>This camera is unavailable or does not belong to your household.</p>
        <button className="secondary" onClick={onBack}>
          Back to Cameras
        </button>
      </div>
    );
  }

  const viewers = cameras.reduce(
    (total, camera) => total + camera.viewerCount,
    0,
  );
  const healthy =
    device.online && device.enabled && !device.privacyMode && !device.revoked;
  const connectionLabel = device.privacyMode
    ? 'Privacy mode on'
    : device.revoked
      ? 'Access revoked'
      : !device.enabled
        ? 'Pairing disabled'
        : device.online
          ? 'Online'
          : 'Offline';
  const health = deviceHealth(device, Date.now());
  const overheating = canManageSettings && healthy && health.hot;
  const warning = overheating
    ? 'The device reports high heat. Let it cool in a ventilated place before relying on live video.'
    : healthy && health.low
      ? 'Battery is low. Connect this camera to power to keep it available.'
      : null;
  const needsReconnect =
    Boolean(onReconnect) &&
    device.canRemove &&
    device.platform === 'android' &&
    (!device.online || device.revoked) &&
    (!device.privacyMode || device.revoked);
  const switchableCameras = cameras.filter(
    (camera) => camera.canFlip && camera.enabled && !camera.credentialRevoked,
  );
  const canControlPrivacy =
    canManageSettings || cameras.some((camera) => camera.canPause);
  const guidance = deviceGuidance({
    cameraCount: cameras.length,
    enabled: device.enabled,
    online: device.online,
    platform: device.platform,
    privacyMode: device.privacyMode,
    revoked: device.revoked,
  });

  return (
    <div
      className="camera-settings-sheet"
      role="region"
      aria-label={`${device.name} settings`}
    >
      <header className="camera-settings-sheet-head">
        <button
          type="button"
          className="camera-settings-close"
          aria-label="Close camera settings"
          onClick={onBack}
        >
          <Icon name="close" />
        </button>
        <div className="camera-settings-identity">
          <span className="camera-settings-eyebrow">
            {deviceKindLabel(device)}
          </span>
          {renamingDevice ? (
            <>
              <h2 id="camera-settings-title" className="visually-hidden">
                {device.name} settings
              </h2>
              <InlineRename
                value={device.name}
                ariaLabel="Rename this camera"
                className="inline-rename-heading"
                explicitActions
                onSubmit={(name) => {
                  setRenamingDevice(false);
                  onRename(device, name);
                }}
                onCancel={() => setRenamingDevice(false)}
              />
            </>
          ) : (
            <div className="camera-settings-titleline">
              <h2 id="camera-settings-title">{device.name}</h2>
              {canManageSettings && (
                <button
                  type="button"
                  className="camera-settings-rename"
                  aria-label="Rename this camera"
                  onClick={() => setRenamingDevice(true)}
                >
                  <Icon name="edit" />
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      <div className="camera-settings-sheet-body">
        {error && (
          <p role="alert" className="camera-settings-error">
            {error}
          </p>
        )}
        <section className="camera-settings-summary" aria-label="Device health">
          <div>
            <span>Connection</span>
            <strong className={healthy ? 'online' : 'offline'}>
              {connectionLabel}
            </strong>
          </div>
          <div>
            <span>Last seen</span>
            <strong>{relativeLastSeen(device.lastSeenAt)}</strong>
          </div>
          <div>
            <span>Viewers</span>
            <strong>{viewers}</strong>
          </div>
        </section>

        {(needsReconnect || warning || guidance.attention) && (
          <section
            className="camera-settings-notice"
            aria-label="Camera attention"
          >
            <span className="camera-settings-notice-icon" aria-hidden="true">
              <Icon name="alert" />
            </span>
            <div>
              <strong>
                {overheating
                  ? 'Device overheating'
                  : warning
                    ? 'Low battery'
                    : guidance.title}
              </strong>
              <p>{warning ?? guidance.summary}</p>
              {guidance.attention && (
                <ol className="camera-recovery-steps">
                  {guidance.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              )}
              {needsReconnect && onReconnect && (
                <div className="camera-settings-inline-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => onReconnect(device)}
                  >
                    Reconnect
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        <section className="camera-settings-group">
          <div className="camera-settings-group-head">
            <div>
              <h3>{cameras.length > 1 ? 'Cameras' : 'Camera'}</h3>
              <p>Live view and source information.</p>
            </div>
            {switchableCameras.length > 1 &&
              device.online &&
              !device.privacyMode && (
                <CameraFlipButton
                  sources={switchableCameras}
                  activeId={
                    (
                      switchableCameras.find((camera) => camera.streaming) ??
                      switchableCameras.find((camera) => camera.online) ??
                      switchableCameras[0]!
                    ).id
                  }
                  onSwitch={(id) => {
                    const target = cameras.find((camera) => camera.id === id);
                    if (target) onSwitchSource(target);
                  }}
                />
              )}
          </div>
          {cameras.length === 0 ? (
            <p className="camera-settings-empty">
              No camera paired to this device yet.
            </p>
          ) : (
            <div className="camera-settings-source-grid">
              {cameras.map((camera) => (
                <div className="camera-settings-source" key={camera.id}>
                  <CameraTile
                    camera={camera}
                    onOpen={onLive}
                    previewOnHover={false}
                    conciseStatus
                    {...(needsReconnect && onReconnect
                      ? { onReconnect: () => onReconnect(device) }
                      : {})}
                    {...(canManageSettings ? { onRename: onCameraRename } : {})}
                    onDelete={onCameraDelete}
                    {...(onCameraLeave ? { onLeave: onCameraLeave } : {})}
                  />
                  {(camera.facing !== 'unknown' ||
                    (camera.capabilities &&
                      Object.values(camera.capabilities).some(
                        (value) => value !== false,
                      ))) && (
                    <p className="camera-settings-source-meta">
                      {camera.facing !== 'unknown' && (
                        <span>
                          {camera.facing[0]?.toUpperCase()}
                          {camera.facing.slice(1)} source
                        </span>
                      )}
                      {camera.capabilities &&
                        Object.values(camera.capabilities).some(
                          (value) => value !== false,
                        ) && (
                          <span>{capabilitySummary(camera.capabilities)}</span>
                        )}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {device.platform === 'android' && canControlPrivacy && (
          <section className="camera-settings-group camera-settings-privacy">
            <div className="camera-settings-group-head">
              <div>
                <h3>Privacy</h3>
                <p>Pause capture from every camera on this phone.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={device.privacyMode}
                aria-label="Device privacy"
                className={`camera-settings-switch ${device.privacyMode ? 'is-on' : ''}`}
                onClick={() => onPrivacy(device)}
              >
                <span />
              </button>
            </div>
            <p className="camera-settings-boundary">
              Local privacy is the fastest way to stop camera and microphone
              capture.
            </p>
          </section>
        )}

        {canManageSettings && !device.revoked && cameras.length > 0 && (
          <CameraUseCasePanel
            cameras={cameras}
            onApplied={() => setMotionRevision((value) => value + 1)}
          />
        )}

        {device.platform === 'android' &&
          canManageSettings &&
          !device.revoked && (
            <MotionSettingsPanel
              key={motionRevision}
              deviceId={device.id}
              cameras={cameras}
              {...(driveState ? { driveState } : {})}
            />
          )}

        <section className="camera-settings-group">
          <div className="camera-settings-group-head">
            <div>
              <h3>Device information</h3>
            </div>
          </div>
          <dl className="camera-settings-info-list">
            <div>
              <dt>Device</dt>
              <dd>{deviceKindLabel(device)}</dd>
            </div>
            <div>
              <dt>Power</dt>
              <dd>{health.power}</dd>
            </div>
            {device.platform === 'android' && canManageSettings && (
              <div>
                <dt>Heat</dt>
                <dd>{health.heat}</dd>
              </div>
            )}
            {device.platform === 'android' && (
              <div>
                <dt>Health updated</dt>
                <dd>{health.updated}</dd>
              </div>
            )}
            <div>
              <dt>Capabilities</dt>
              <dd>{capabilitySummary(device.capabilities)}</dd>
            </div>
            <div>
              <dt>Software version</dt>
              <dd>{device.softwareVersion ?? 'Not reported'}</dd>
            </div>
            <div>
              <dt>Access</dt>
              <dd>
                {device.revoked
                  ? 'Revoked'
                  : device.enabled
                    ? 'Active'
                    : 'Disabled'}
              </dd>
            </div>
          </dl>
        </section>

        {(device.canRemove ||
          (onLeave && cameras.some((camera) => camera.canLeave))) && (
          <section className="camera-settings-group camera-settings-danger-wrap">
            <div className="camera-settings-danger">
              <h3>
                {device.canRemove ? 'Remove camera' : 'Leave this camera'}
              </h3>
              <p>
                {device.canRemove
                  ? 'Disconnects every source paired to this camera. You can pair the device again later.'
                  : 'You will stop seeing this camera. It stays paired and visible to the rest of the household.'}
              </p>
              {device.canRemove ? (
                <button className="danger" onClick={() => onDelete(device)}>
                  Remove camera
                </button>
              ) : (
                <button className="danger" onClick={() => onLeave?.(device)}>
                  Leave this camera
                </button>
              )}
            </div>
          </section>
        )}
      </div>

      <footer className="camera-settings-sheet-foot">
        <span>
          Device changes apply immediately. Motion settings save separately.
        </span>
        <button type="button" className="secondary" onClick={onBack}>
          Done
        </button>
      </footer>
    </div>
  );
}
