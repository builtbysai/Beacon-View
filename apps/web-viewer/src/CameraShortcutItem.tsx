import { useId, useState } from 'react';
import { isAndroidApp } from './android-shell';
import { Icon } from './Icon';
import { ModalDialog } from './ModalDialog';
import { cameraShortcutPath } from './camera-shortcut-return';
import './CameraShortcut.css';

export function cameraShortcut(origin: string, id: string, name: string) {
  if (
    !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin) ||
    !cameraShortcutPath('/cameras/' + id)
  )
    return null;
  try {
    if (new URL(origin).origin !== origin) return null;
  } catch {
    return null;
  }
  const label = Array.from(
    name
      .replace(/[\p{Cc}\p{Cf}<>:"/\\|?*.]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim(),
  )
    .slice(0, 48)
    .join('')
    .trim();
  return {
    href: origin + '/cameras/' + id,
    label: 'Beacon View - ' + (label || 'Camera'),
  };
}

type ShortcutCamera = { id: string; name: string; deviceName?: string };

export function CameraShortcutItem({
  camera,
  open,
}: {
  camera: ShortcutCamera;
  open: () => void;
}) {
  if (
    isAndroidApp() ||
    !cameraShortcut(
      window.location.origin,
      camera.id,
      camera.deviceName || camera.name,
    )
  )
    return null;
  return (
    <button role="menuitem" type="button" onClick={open}>
      <Icon name="browser" />
      Desktop shortcut
    </button>
  );
}

export function CameraShortcutDialog({
  camera,
  onDismiss,
}: {
  camera: ShortcutCamera;
  onDismiss: () => void;
}) {
  const title = useId();
  const [copyStatus, setCopyStatus] = useState('');
  const shortcut = cameraShortcut(
    window.location.origin,
    camera.id,
    camera.deviceName || camera.name,
  );
  if (!shortcut) return null;
  return (
    <ModalDialog labelledBy={title} onDismiss={onDismiss}>
      <section className="confirm-modal camera-shortcut-dialog">
        <h2 id={title}>Desktop shortcut</h2>
        <p className="confirm-modal-body">
          Drag this link from your browser onto your desktop.
        </p>
        <a
          className="camera-shortcut-link"
          href={shortcut.href}
          draggable="true"
        >
          <Icon name="browser" />
          <span>{shortcut.label}</span>
        </a>
        <p className="confirm-modal-body">
          On Windows, you can also copy the link, right-click your desktop, then
          choose New → Shortcut, paste it, then name it and finish.
        </p>
        <p className="confirm-modal-body">
          Opening the shortcut still requires access to this camera.
        </p>
        {copyStatus && (
          <p className="camera-shortcut-status" role="status">
            {copyStatus}
          </p>
        )}
        <div className="confirm-modal-actions">
          <button className="btn secondary" onClick={onDismiss} type="button">
            Done
          </button>
          <button
            className="btn primary"
            type="button"
            onClick={() => {
              void (async () => {
                try {
                  await navigator.clipboard.writeText(shortcut.href);
                  setCopyStatus('Link copied.');
                } catch {
                  setCopyStatus('Copy the camera link manually.');
                }
              })();
            }}
          >
            Copy link
          </button>
        </div>
        {copyStatus === 'Copy the camera link manually.' && (
          <input
            className="camera-shortcut-url"
            readOnly
            value={shortcut.href}
            aria-label="Camera shortcut address"
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
      </section>
    </ModalDialog>
  );
}
