import { CameraShortcutDialog, CameraShortcutItem } from './CameraShortcutItem';
import { type CameraUseCase, cameraUseCase } from './camera-use-case';
import { useState } from 'react';
import { cameraStatus, type CameraAvailability } from './camera-status';
import { Icon } from './Icon';
import { InlineRename } from './InlineRename';
import { LiveVideo } from './LazyLiveVideo';
import { WALL_TILE_KBPS } from './data-saver';
import { useHoverPreview } from './useHoverPreview';
import { OverflowMenu } from './OverflowMenu';
import './CameraTile.css';

export interface TileCamera extends CameraAvailability {
  id: string;
  deviceId: string;
  deviceName: string;
  name: string;
  facing: string;
  platform: 'android' | 'browser';
  useCase?: CameraUseCase;
  viewerCount: number;
  lastSeenAt: string | null;
  canRemove?: boolean;
  canLeave?: boolean;
}

export function CameraTile({
  camera,
  highlighted,
  groupedByHost = false,
  onOpen,
  onDevice,
  onReconnect,
  onRename,
  onDelete,
  onLeave,
  onContinueCamera,
  previewOnHover = true,
  conciseStatus = false,
}: {
  camera: TileCamera;
  highlighted?: boolean;
  groupedByHost?: boolean;
  onOpen: (camera: TileCamera) => void;
  onDevice?: (deviceId: string) => void;
  onReconnect?: (camera: TileCamera) => void;
  onRename?: (camera: TileCamera, name: string) => void;
  onDelete?: (camera: TileCamera) => void;
  onLeave?: (camera: TileCamera) => void;
  onContinueCamera?: () => void;
  previewOnHover?: boolean;
  conciseStatus?: boolean;
}) {
  const [shortcutOpen, setShortcutOpen] = useState(false);
  const state = cameraStatus(camera, Boolean(onContinueCamera));
  const [renaming, setRenaming] = useState(false);
  const { previewing, startHover, endHover } = useHoverPreview(
    camera.id,
    previewOnHover && state.available && !renaming,
  );
  const showRemove = Boolean(onDelete && camera.canRemove);
  const showLeave = Boolean(onLeave && camera.canLeave && !camera.canRemove);
  const hasMenu = Boolean(
    onDevice || onReconnect || onRename || showRemove || showLeave,
  );
  const showSettings = !state.available && Boolean(onDevice);
  const primaryName = groupedByHost ? camera.deviceName : camera.name;

  return (
    <article
      className={`camera-tile${highlighted ? ' camera-tile-highlight' : ''}`}
      onPointerEnter={startHover}
      onPointerLeave={endHover}
      onPointerCancel={endHover}
    >
      <button
        type="button"
        className="camera-tile-open"
        aria-label={`${state.label}. ${showSettings ? 'Camera settings' : 'View live'}: ${primaryName}`}
        disabled={!state.available && !showSettings}
        onClick={() => {
          if (showSettings) onDevice?.(camera.deviceId);
          else if (state.available && !renaming) {
            endHover();
            onOpen(camera);
          }
        }}
      >
        <span className="camera-tile-frame">
          {previewing ? (
            <LiveVideo
              camera={camera}
              compact
              maxVideoKbps={WALL_TILE_KBPS}
              enabled
              deviceName={camera.deviceName}
            />
          ) : (
            <span
              className="camera-tile-placeholder"
              data-tone={state.tone}
              aria-hidden="true"
            >
              {showSettings ? (
                <span className="camera-tile-settings">
                  <Icon name="settings" />
                  Camera settings
                </span>
              ) : (
                conciseStatus && <Icon name="camera" />
              )}
            </span>
          )}
          <span
            className={`camera-tile-status status-badge status-${state.tone}`}
          >
            {state.label}
          </span>
          {state.available && camera.viewerCount > 0 && (
            <span className="camera-tile-viewers" aria-hidden="true">
              <Icon name="eye" />
              {camera.viewerCount}
            </span>
          )}
        </span>
      </button>

      <div className="camera-tile-footer">
        <div
          className="camera-tile-identity-wrapper"
          onClick={() => {
            if (state.available && !renaming) {
              endHover();
              onOpen(camera);
            }
          }}
        >
          <span className="camera-tile-identity">
            {renaming ? (
              <InlineRename
                value={primaryName}
                ariaLabel={`Rename ${primaryName}`}
                onSubmit={(name) => {
                  setRenaming(false);
                  onRename?.(camera, name);
                }}
                onCancel={() => setRenaming(false)}
              />
            ) : (
              <strong
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if (onRename) setRenaming(true);
                }}
              >
                {primaryName}
              </strong>
            )}
            <span className="camera-tile-secondary-status">
              {camera.platform === 'android' ? 'Android device' : 'Browser'}
              {camera.useCase && camera.useCase !== 'general' && (
                <> · {cameraUseCase(camera.useCase).label}</>
              )}
              {!conciseStatus && <> · {state.hint}</>}
            </span>
          </span>
        </div>

        {hasMenu && (
          <OverflowMenu
            anchorClassName="overflow-menu-container"
            label={`${primaryName} options`}
          >
            {(close) => (
              <>
                <button
                  role="menuitem"
                  type="button"
                  disabled={!state.available}
                  onClick={() => {
                    close();
                    endHover();
                    onOpen(camera);
                  }}
                >
                  <Icon name="eye" />
                  Open live view
                </button>
                <CameraShortcutItem
                  camera={camera}
                  open={() => {
                    close();
                    endHover();
                    setShortcutOpen(true);
                  }}
                />
                {onDevice && (
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      close();
                      onDevice(camera.deviceId);
                    }}
                  >
                    <Icon name="settings" />
                    Camera settings
                  </button>
                )}
                {onReconnect && (
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      close();
                      onReconnect(camera);
                    }}
                  >
                    <Icon name="refresh" />
                    Reconnect camera
                  </button>
                )}
                {onRename && (
                  <button
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      close();
                      setRenaming(true);
                    }}
                  >
                    <Icon name="edit" />
                    Rename
                  </button>
                )}
                {showRemove && (
                  <button
                    role="menuitem"
                    type="button"
                    className="camera-tile-menu-danger"
                    onClick={() => {
                      close();
                      onDelete!(camera);
                    }}
                  >
                    <Icon name="trash" />
                    Remove camera
                  </button>
                )}
                {showLeave && (
                  <button
                    role="menuitem"
                    type="button"
                    className="camera-tile-menu-danger"
                    onClick={() => {
                      close();
                      onLeave!(camera);
                    }}
                  >
                    <Icon name="eyeOff" />
                    Leave this camera
                  </button>
                )}
              </>
            )}
          </OverflowMenu>
        )}
      </div>
      {onContinueCamera && (
        <button
          className="camera-tile-resume"
          type="button"
          onClick={onContinueCamera}
        >
          <Icon name="camera" />{' '}
          {state.available ? 'Open Camera Mode' : 'Continue as camera'}
        </button>
      )}
      {shortcutOpen && (
        <CameraShortcutDialog
          camera={camera}
          onDismiss={() => setShortcutOpen(false)}
        />
      )}
    </article>
  );
}
