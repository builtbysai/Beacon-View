import { useEffect, useRef, useState } from 'react';
import { request } from './api';
import { friendlyError } from './friendly-errors';
import { registerAndroidAlerts, removeAndroidAlerts } from './android-push';
import { androidApp, isAndroidApp } from './android-shell';
import { desktopSupportsAlerts, isDesktopShell } from './desktop-shell';
import { useSettingsAutosave } from './SettingsAutosave';
import { SettingsRow } from './SettingsUI';
import { Switch } from './Switch';
import { randomUuid } from './random-id';
import './NotificationSettings.css';

interface Preference {
  deviceId: string;
  deviceName: string;
  motionEnabled: boolean;
  offlineEnabled: boolean;
  motionSnoozedUntil?: string | null;
  quietHours: { start: string; end: string; timeZone: string } | null;
}

const REVEAL_INITIAL = 6;
const REVEAL_STEP = 6;

function applicationServerKey(value: string): Uint8Array<ArrayBuffer> {
  const padded =
    value.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (value.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(padded), (character) =>
    character.charCodeAt(0),
  );
  return new Uint8Array(bytes.buffer);
}

let memoryInstallationId: string | null = null;

function installationId(): string {
  const key = 'beacon.notification.installation.v1';
  // Storage can be blocked (private windows, site settings); the id then lasts for
  // this visit instead of breaking the settings page (V81).
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const created = randomUuid();
    localStorage.setItem(key, created);
    return created;
  } catch {
    memoryInstallationId ??= randomUuid();
    return memoryInstallationId;
  }
}

async function browserSubscription() {
  if (!('serviceWorker' in navigator))
    throw new Error('Browser status unavailable');
  const registration = await navigator.serviceWorker.getRegistration('/');
  return registration?.pushManager.getSubscription();
}

export async function disableWebNotifications(): Promise<void> {
  // Inside the Android app, alerts are the app's own (Firebase), not a browser push subscription.
  if (isAndroidApp()) {
    await removeAndroidAlerts().catch(() => undefined);
    return;
  }
  if (isDesktopShell()) return;
  const id = localStorage.getItem(WEB_KEY);
  const subscription = await browserSubscription();
  if (subscription && !(await subscription.unsubscribe())) return;
  if (id) await removeSubscription(WEB_KEY, id);
}

const WEB_KEY = 'beacon.notification.subscription.v1';
const DESKTOP_SUBSCRIPTION_KEY = 'beacon.notification.desktop-subscription.v1';
const DESKTOP_PENDING_KEY = 'beacon.notification.desktop-disable-pending.v1';

function requireCurrent(key: string, id: string | null) {
  if (localStorage.getItem(key) !== id) throw new Error('Subscription changed');
}

async function removeSubscription(key: string, id: string) {
  requireCurrent(key, id);
  // request returns undefined only for 204. A scoped 404 can mean another session.
  const result = await request<unknown>(
    `/api/notification-subscriptions/${encodeURIComponent(id)}`,
    { method: 'DELETE', redirect: 'error' },
  );
  requireCurrent(key, id);
  if (result !== undefined) throw new Error('Cleanup unconfirmed');
  localStorage.removeItem(key);
  if (
    key === DESKTOP_SUBSCRIPTION_KEY &&
    localStorage.getItem(DESKTOP_PENDING_KEY) === id
  )
    localStorage.removeItem(DESKTOP_PENDING_KEY);
}

function storedSubscription(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function NotificationSettings({
  webPushAvailable: serverWebPushAvailable = true,
}: {
  webPushAvailable?: boolean;
}) {
  // Electron has no push service, so the desktop app cannot hold a Web Push
  // subscription even though the API objects exist (ADR 0082). Newer desktop
  // apps receive the same alerts over their own realtime connection instead
  // (ADR 0083); older ones honestly report alerts as unavailable.
  const desktopShell = isDesktopShell();
  const desktopAlerts = desktopSupportsAlerts();
  // The Android app has its own alert channel (Firebase), run through the app (ADR 0121).
  const androidAlerts = isAndroidApp();
  const webPushAvailable =
    serverWebPushAvailable && !desktopShell && !androidAlerts;
  const channelAvailable = desktopAlerts || webPushAvailable || androidAlerts;
  const { run } = useSettingsAutosave();
  const [preferences, setPreferences] = useState<Preference[] | null>(null);
  const [enabled, setEnabled] = useState(
    () =>
      desktopAlerts && storedSubscription(DESKTOP_SUBSCRIPTION_KEY) !== null,
  );
  const [pending, setPending] = useState<
    '' | 'check' | 'local' | 'server' | 'missing'
  >('');
  const [checkedId, setCheckedId] = useState<string | null>(null);
  const [checkRevision, setCheckRevision] = useState(0);
  const [checking, setChecking] = useState(
    androidAlerts ||
      desktopAlerts ||
      (webPushAvailable && 'serviceWorker' in navigator) ||
      (!desktopShell && Boolean(storedSubscription(WEB_KEY))),
  );
  const [channelBusy, setChannelBusy] = useState(false);
  const [channelError, setChannelError] = useState('');
  const [preferencesError, setPreferencesError] = useState(false);
  const [visible, setVisible] = useState(REVEAL_INITIAL);
  const latestPreferences = useRef<Preference[]>([]);
  const confirmedPreferences = useRef(new Map<string, Preference>());
  const saveChains = useRef(new Map<string, Promise<void>>());
  const editVersions = useRef(new Map<string, number>());

  function loadPreferences() {
    setPreferencesError(false);
    setPreferences(null);
    void request<{ preferences: Preference[] }>('/api/notification-preferences')
      .then((result) => {
        latestPreferences.current = result.preferences;
        confirmedPreferences.current = new Map(
          result.preferences.map((item) => [item.deviceId, item]),
        );
        setPreferences(result.preferences);
      })
      .catch(() => {
        setPreferencesError(true);
        setPreferences([]);
      });
  }

  useEffect(() => {
    loadPreferences();
  }, []);

  useEffect(() => {
    let active = true;
    async function checkChannel() {
      try {
        if (androidAlerts) {
          const hello = await androidApp.hello();
          if (active) {
            setEnabled(hello.push?.enabled === true);
            setPending('');
          }
        } else if (desktopAlerts) {
          const id = localStorage.getItem(DESKTOP_SUBSCRIPTION_KEY);
          if (active) {
            setCheckedId(id);
            setEnabled(Boolean(id));
            setPending(
              id && localStorage.getItem(DESKTOP_PENDING_KEY) === id
                ? 'local'
                : '',
            );
          }
        } else if (
          !desktopShell &&
          ((webPushAvailable && 'serviceWorker' in navigator) ||
            storedSubscription(WEB_KEY))
        ) {
          const id = localStorage.getItem(WEB_KEY);
          const subscription = await browserSubscription();
          requireCurrent(WEB_KEY, id);
          if (!active) return;
          setCheckedId(id);
          setEnabled(Boolean(subscription));
          setPending(!subscription && id ? 'server' : '');
        } else if (active) {
          setEnabled(false);
          setPending('');
        }
      } catch {
        if (active) setPending('check');
      } finally {
        if (active) setChecking(false);
      }
    }
    void checkChannel();
    return () => {
      active = false;
    };
  }, [checkRevision]);

  async function enableDesktopAlerts() {
    const result = await request<{ id: string }>(
      '/api/notification-subscriptions',
      {
        method: 'POST',
        body: JSON.stringify({
          channel: 'desktop',
          deviceLabel: 'Beacon desktop app',
          installationId: installationId(),
        }),
      },
    );
    requireCurrent(DESKTOP_SUBSCRIPTION_KEY, null);
    localStorage.setItem(DESKTOP_SUBSCRIPTION_KEY, result.id);
    setCheckedId(result.id);
  }

  async function enableChannel() {
    setChannelBusy(true);
    setChannelError('');
    try {
      if (androidAlerts) {
        await registerAndroidAlerts();
        setEnabled(true);
        return;
      }
      requireCurrent(desktopAlerts ? DESKTOP_SUBSCRIPTION_KEY : WEB_KEY, null);
      if (desktopAlerts) {
        await enableDesktopAlerts();
        setEnabled(true);
        return;
      }
      if (!('serviceWorker' in navigator) || !('PushManager' in window))
        throw new Error('This browser does not support notifications.');
      if ((await Notification.requestPermission()) !== 'granted')
        throw new Error(
          'Notifications were not allowed. Change this in your browser settings.',
        );
      const config = await request<{ publicKey: string }>(
        '/api/notification-config/web-push-key',
      );
      const registration = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
      });
      const subscription = await registration.pushManager.subscribe({
        applicationServerKey: applicationServerKey(config.publicKey),
        userVisibleOnly: true,
      });
      const result = await request<{ id: string }>(
        '/api/notification-subscriptions',
        {
          method: 'POST',
          body: JSON.stringify({
            channel: 'web_push',
            installationId: installationId(),
            deviceLabel: 'Beacon web viewer',
            subscription: subscription.toJSON(),
          }),
        },
      ).catch(async (error: unknown) => {
        await subscription.unsubscribe().catch(() => false);
        throw error;
      });
      requireCurrent(WEB_KEY, null);
      localStorage.setItem(WEB_KEY, result.id);
      setCheckedId(result.id);
      setEnabled(true);
    } catch (error) {
      if (
        !androidAlerts &&
        storedSubscription(desktopAlerts ? DESKTOP_SUBSCRIPTION_KEY : WEB_KEY)
      ) {
        setPending('check');
        return;
      }
      setChannelError(
        friendlyError(error, 'Notifications couldn’t be turned on. Try again.'),
      );
    } finally {
      setChannelBusy(false);
    }
  }

  async function disableChannel() {
    setChannelBusy(true);
    setChannelError('');
    const key = desktopAlerts ? DESKTOP_SUBSCRIPTION_KEY : WEB_KEY;
    let localOff = false;
    try {
      if (androidAlerts) await removeAndroidAlerts();
      else {
        requireCurrent(key, checkedId);
        if (desktopAlerts && checkedId) {
          localStorage.setItem(DESKTOP_PENDING_KEY, checkedId);
        } else if (!desktopAlerts) {
          const subscription = await browserSubscription();
          requireCurrent(key, checkedId);
          if (subscription && !(await subscription.unsubscribe())) {
            setPending('local');
            return;
          }
          localOff = true;
          setEnabled(false);
        }
        if (!checkedId) {
          setPending('missing');
          return;
        }
        await removeSubscription(key, checkedId);
        setCheckedId(null);
      }
      setPending('');
      setEnabled(false);
    } catch {
      setPending(
        !androidAlerts && storedSubscription(key) !== checkedId
          ? 'check'
          : localOff
            ? 'server'
            : 'local',
      );
    } finally {
      setChannelBusy(false);
    }
  }

  function updatePreference(
    deviceId: string,
    update: (preference: Preference) => Preference,
    snoozeMinutes?: number,
  ) {
    const current = latestPreferences.current.find(
      (item) => item.deviceId === deviceId,
    );
    if (!current) return;
    const next = update(current);
    const version = (editVersions.current.get(deviceId) ?? 0) + 1;
    editVersions.current.set(deviceId, version);
    latestPreferences.current = latestPreferences.current.map((item) =>
      item.deviceId === deviceId ? next : item,
    );
    setPreferences(latestPreferences.current);
    run(async () => {
      const prior = saveChains.current.get(deviceId) ?? Promise.resolve();
      const save = prior
        .catch(() => undefined)
        .then(async () => {
          const result = await request<{ preference: Preference }>(
            `/api/notification-preferences/${encodeURIComponent(deviceId)}${snoozeMinutes === undefined ? '' : '/motion-snooze'}`,
            {
              method: 'PUT',
              body: JSON.stringify(
                snoozeMinutes === undefined
                  ? {
                      motionEnabled: next.motionEnabled,
                      offlineEnabled: next.offlineEnabled,
                      quietHours: next.quietHours,
                    }
                  : { minutes: snoozeMinutes },
              ),
            },
          );
          confirmedPreferences.current.set(deviceId, result.preference);
          if (editVersions.current.get(deviceId) === version) {
            latestPreferences.current = latestPreferences.current.map((item) =>
              item.deviceId === deviceId ? result.preference : item,
            );
            setPreferences(latestPreferences.current);
          }
        });
      saveChains.current.set(deviceId, save);
      try {
        await save;
      } catch (error) {
        if (editVersions.current.get(deviceId) === version) {
          const confirmed = confirmedPreferences.current.get(deviceId);
          if (confirmed) {
            latestPreferences.current = latestPreferences.current.map((item) =>
              item.deviceId === deviceId ? confirmed : item,
            );
            setPreferences(latestPreferences.current);
          }
        }
        throw error;
      } finally {
        if (saveChains.current.get(deviceId) === save) {
          saveChains.current.delete(deviceId);
        }
      }
    });
  }

  if (preferences === null) {
    return <p className="settings-card-inline-message">Loading…</p>;
  }

  const visiblePreferences = preferences.slice(0, visible);
  const remaining = preferences.length - visiblePreferences.length;

  if (preferencesError) {
    return (
      <p role="alert" className="settings-card-inline-message">
        Notification settings could not be loaded.{' '}
        <button type="button" className="secondary" onClick={loadPreferences}>
          Retry
        </button>
      </p>
    );
  }

  return (
    <div className="notification-settings">
      <SettingsRow
        title={
          androidAlerts
            ? 'Phone alerts'
            : desktopShell
              ? 'Desktop alerts'
              : 'Browser notifications'
        }
        description={
          androidAlerts
            ? 'Show private Beacon alerts on this phone, even while the app is closed.'
            : desktopAlerts
              ? 'Show private Beacon alerts on this computer, even while the window is closed.'
              : desktopShell
                ? 'Update the Beacon desktop app to receive alerts here, or turn them on in Chrome, Edge, or the Android app.'
                : 'Receive private Beacon alerts on this browser.'
        }
      >
        <div className="notification-channel-action">
          <span
            className={
              enabled && !pending && !checking
                ? 'pill pill-on'
                : channelAvailable
                  ? 'pill'
                  : 'pill pill-warn'
            }
          >
            {checking
              ? 'Checking…'
              : pending
                ? 'Pending'
                : enabled
                  ? 'On'
                  : channelAvailable
                    ? 'Off'
                    : 'Unavailable'}
          </span>
          <button
            className="secondary"
            disabled={
              checking || channelBusy || (!channelAvailable && !pending)
            }
            onClick={() => {
              if (pending === 'check') {
                setChecking(true);
                setCheckRevision((revision) => revision + 1);
              } else
                void (pending || enabled ? disableChannel() : enableChannel());
            }}
          >
            {checking
              ? 'Checking…'
              : channelBusy
                ? 'Updating…'
                : pending
                  ? 'Retry'
                  : enabled
                    ? 'Turn off'
                    : channelAvailable
                      ? 'Turn on'
                      : 'Unavailable'}
          </button>
        </div>
      </SettingsRow>
      {pending && !channelBusy && (
        <p role="alert" className="settings-card-inline-message">
          {pending === 'check'
            ? 'Alert status could not be checked. Retry to check again.'
            : pending === 'missing'
              ? 'The saved subscription ID is missing. We couldn’t verify server cleanup.'
              : pending === 'server'
                ? 'Alerts are off in this browser. Account cleanup is unconfirmed. Retry from the original session.'
                : desktopAlerts
                  ? 'Desktop alerts may still arrive. Retry from the original session.'
                  : 'We couldn’t confirm alerts are off. Try again.'}
        </p>
      )}
      {channelError && (
        <p role="alert" className="settings-card-inline-message">
          {channelError}
        </p>
      )}

      {preferences.length === 0 ? (
        <div className="notification-empty">
          <p>Pair a camera to choose which alerts it sends.</p>
        </div>
      ) : (
        <>
          <p className="notification-snooze-help">
            Snooze pauses your motion alerts for one camera across your
            signed-in devices. Motion history, camera problems, and security
            alerts continue. Quiet hours and Home/Away settings still apply
            after snooze ends.
          </p>
          <div className="notification-table" role="table">
            <div className="notification-table-head" role="row">
              <span role="columnheader">Camera</span>
              <span role="columnheader">Motion</span>
              <span role="columnheader">Camera problems</span>
              <span role="columnheader">Quiet hours</span>
            </div>
            {visiblePreferences.map((preference) => (
              <NotificationCameraRow
                key={preference.deviceId}
                preference={preference}
                onChange={(update) =>
                  updatePreference(preference.deviceId, update)
                }
                onSnooze={(minutes) =>
                  updatePreference(
                    preference.deviceId,
                    (item) => ({
                      ...item,
                      motionSnoozedUntil:
                        minutes === 0
                          ? null
                          : new Date(
                              Date.now() + minutes * 60_000,
                            ).toISOString(),
                    }),
                    minutes,
                  )
                }
              />
            ))}
          </div>
          {(remaining > 0 || preferences.length > REVEAL_INITIAL) && (
            <div className="notification-reveal">
              <span>
                {visiblePreferences.length} of {preferences.length} cameras
              </span>
              {remaining > 0 && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    setVisible((count) =>
                      Math.min(preferences.length, count + REVEAL_STEP),
                    )
                  }
                >
                  Load {Math.min(REVEAL_STEP, remaining)} more
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function NotificationCameraRow({
  preference,
  onChange,
  onSnooze,
}: {
  preference: Preference;
  onChange: (update: (preference: Preference) => Preference) => void;
  onSnooze: (minutes: number) => void;
}) {
  const quietHours = preference.quietHours;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const snoozedUntil = preference.motionSnoozedUntil
    ? new Date(preference.motionSnoozedUntil)
    : null;
  const snoozed = snoozedUntil !== null && snoozedUntil.getTime() > now;
  return (
    <div className="notification-table-row" role="row">
      <span className="notification-table-name" role="cell">
        {preference.deviceName}
      </span>
      <span
        className="notification-table-cell notification-motion-cell"
        role="cell"
      >
        <span className="notification-table-label">Motion</span>
        <Switch
          label={`Motion alerts for ${preference.deviceName}`}
          checked={preference.motionEnabled}
          onChange={(checked) =>
            onChange((item) => ({ ...item, motionEnabled: checked }))
          }
        />
        <span className="notification-motion-snooze">
          <label>
            <span className="visually-hidden">
              Snooze motion alerts for {preference.deviceName}
            </span>
            <select
              aria-label={`Snooze motion alerts for ${preference.deviceName}`}
              value=""
              disabled={!preference.motionEnabled && !snoozed}
              onChange={(event) => {
                if (event.target.value) onSnooze(Number(event.target.value));
              }}
            >
              <option value="">
                {snoozed ? 'Extend snooze' : 'Snooze motion'}
              </option>
              <option value="15">15 minutes</option>
              <option value="30">30 minutes</option>
              <option value="60">60 minutes</option>
            </select>
          </label>
          {snoozed && (
            <>
              <small>
                Until{' '}
                {snoozedUntil.toLocaleTimeString([], {
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </small>
              <button
                type="button"
                className="secondary"
                aria-label={`Resume motion alerts for ${preference.deviceName}`}
                onClick={() => onSnooze(0)}
              >
                Resume alerts
              </button>
            </>
          )}
        </span>
      </span>
      <span className="notification-table-cell" role="cell">
        <span className="notification-table-label">Camera problems</span>
        <Switch
          label={`Camera problem alerts for ${preference.deviceName}`}
          checked={preference.offlineEnabled}
          onChange={(checked) =>
            onChange((item) => ({ ...item, offlineEnabled: checked }))
          }
        />
      </span>
      <span
        className="notification-table-cell notification-table-quiet"
        role="cell"
      >
        <span className="notification-table-label notification-quiet-heading">
          <span>Quiet hours</span>
          <small>Pause alerts during this window</small>
        </span>
        <Switch
          label={`Quiet hours for ${preference.deviceName}`}
          checked={quietHours !== null}
          onChange={(checked) =>
            onChange((item) => ({
              ...item,
              quietHours: checked
                ? {
                    start: '22:00',
                    end: '07:00',
                    timeZone:
                      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
                  }
                : null,
            }))
          }
        />
        {quietHours && (
          <span className="notification-quiet-hours">
            <label className="notification-time-field">
              <span className="notification-time-caption" aria-hidden="true">
                From
              </span>
              <input
                aria-label={`Quiet hours start for ${preference.deviceName}`}
                type="time"
                value={quietHours.start}
                onChange={(event) =>
                  event.target.value &&
                  onChange((item) =>
                    item.quietHours
                      ? {
                          ...item,
                          quietHours: {
                            ...item.quietHours,
                            start: event.target.value,
                          },
                        }
                      : item,
                  )
                }
              />
            </label>
            <span aria-hidden="true">–</span>
            <label className="notification-time-field">
              <span className="notification-time-caption" aria-hidden="true">
                Until
              </span>
              <input
                aria-label={`Quiet hours end for ${preference.deviceName}`}
                type="time"
                value={quietHours.end}
                onChange={(event) =>
                  event.target.value &&
                  onChange((item) =>
                    item.quietHours
                      ? {
                          ...item,
                          quietHours: {
                            ...item.quietHours,
                            end: event.target.value,
                          },
                        }
                      : item,
                  )
                }
              />
            </label>
            <span className="notification-quiet-zone">
              Time zone: {quietHours.timeZone.replace(/_/g, ' ')}
            </span>
          </span>
        )}
      </span>
    </div>
  );
}
