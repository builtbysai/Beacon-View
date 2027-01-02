import { useEffect, useId, useRef, useState } from 'react';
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

export async function disableWebNotifications(): Promise<void> {
  // Inside the Android app, alerts are the app's own (Firebase), not a browser push subscription.
  if (isAndroidApp()) {
    await removeAndroidAlerts().catch(() => undefined);
    return;
  }
  if ('serviceWorker' in navigator) {
    const registration = await navigator.serviceWorker.getRegistration('/');
    await (
      await registration?.pushManager.getSubscription()
    )
      ?.unsubscribe()
      .catch(() => false);
  }
  const id = localStorage.getItem('beacon.notification.subscription.v1');
  if (id)
    await request(`/api/notification-subscriptions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }).catch(() => undefined);
  localStorage.removeItem('beacon.notification.subscription.v1');
}

const DESKTOP_SUBSCRIPTION_KEY = 'beacon.notification.desktop-subscription.v1';

function storedDesktopSubscription(): string | null {
  try {
    return localStorage.getItem(DESKTOP_SUBSCRIPTION_KEY);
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
    () => desktopAlerts && storedDesktopSubscription() !== null,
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
    if (androidAlerts) {
      void androidApp.hello().then(
        (hello) => setEnabled(hello.push?.enabled === true),
        () => setEnabled(false),
      );
    } else if (!desktopShell && 'serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration('/')
        .then(async (registration) => {
          setEnabled(
            Boolean(await registration?.pushManager.getSubscription()),
          );
        })
        .catch(() => setEnabled(false));
    }
  }, []);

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
    localStorage.setItem(DESKTOP_SUBSCRIPTION_KEY, result.id);
  }

  async function disableDesktopAlerts() {
    const id = storedDesktopSubscription();
    if (id)
      await request(
        `/api/notification-subscriptions/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      ).catch(() => undefined);
    localStorage.removeItem(DESKTOP_SUBSCRIPTION_KEY);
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
      localStorage.setItem('beacon.notification.subscription.v1', result.id);
      setEnabled(true);
    } catch (error) {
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
    try {
      if (androidAlerts) await removeAndroidAlerts();
      else if (desktopAlerts) await disableDesktopAlerts();
      else await disableWebNotifications();
      setEnabled(false);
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
          }
          // Earlier saves can confirm a new schedule while newer controls stay optimistic.
          setPreferences([...latestPreferences.current]);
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
              enabled
                ? 'pill pill-on'
                : channelAvailable
                  ? 'pill'
                  : 'pill pill-warn'
            }
          >
            {enabled ? 'On' : channelAvailable ? 'Off' : 'Unavailable'}
          </span>
          <button
            className="secondary"
            disabled={channelBusy || !channelAvailable}
            onClick={() => void (enabled ? disableChannel() : enableChannel())}
          >
            {channelBusy
              ? 'Updating…'
              : enabled
                ? 'Turn off'
                : channelAvailable
                  ? 'Turn on'
                  : 'Unavailable'}
          </button>
        </div>
      </SettingsRow>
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
            Quiet hours silence new motion and camera problem alerts in the
            saved time zone. Snooze silences motion only. History and security
            alerts are unaffected. Your other alert settings still apply.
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
                saved={confirmedPreferences.current.get(preference.deviceId)}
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

function savedSchedule(
  hours: Preference['quietHours'] | undefined,
  now: number,
) {
  if (hours === null) return 'Saved: quiet hours off';
  const unavailable = 'Saved quiet hours unavailable';
  const validTime = (time: string) =>
    typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  if (
    !hours ||
    !validTime(hours.start) ||
    !validTime(hours.end) ||
    hours.start === hours.end ||
    typeof hours.timeZone !== 'string' ||
    !hours.timeZone
  )
    return unavailable;
  const { start, end, timeZone } = hours;
  try {
    // Match the backend wall-clock calculation, including DST.
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(now);
    const hour = parts.find((part) => part.type === 'hour')?.value;
    const minute = parts.find((part) => part.type === 'minute')?.value;
    const current = `${hour}:${minute}`;
    if (!validTime(current)) return unavailable;
    const overnight = start > end;
    const quiet = overnight
      ? current >= start || current < end
      : current >= start && current < end;
    return `Saved: ${start}–${end}${overnight ? ' overnight' : ''} · ${timeZone.replace(/_/g, ' ')} · ${quiet ? 'Quiet now' : 'Outside quiet hours'}`;
  } catch {
    return unavailable;
  }
}

function NotificationCameraRow({
  preference,
  saved,
  onChange,
  onSnooze,
}: {
  preference: Preference;
  saved: Preference | undefined;
  onChange: (update: (preference: Preference) => Preference) => void;
  onSnooze: (minutes: number) => void;
}) {
  const [draft, setDraft] = useState<Preference['quietHours']>(null);
  const errorId = useId();
  const quietHours = preference.quietHours && (draft ?? preference.quietHours);
  useEffect(() => {
    if (!preference.quietHours) setDraft(null);
  }, [preference.quietHours]);

  function editTime(field: 'start' | 'end', value: string) {
    if (!quietHours) return;
    const next = { ...quietHours, [field]: value };
    if (!next.start || !next.end || next.start === next.end) {
      setDraft(next);
      return;
    }
    setDraft(null);
    onChange((item) => ({ ...item, quietHours: next }));
  }
  const invalid = draft !== null;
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
  const snoozedUntil = saved?.motionSnoozedUntil
    ? new Date(saved.motionSnoozedUntil)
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
                {snoozed ? 'Reset snooze' : 'Snooze motion'}
              </option>
              {[15, 30, 60].map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} {snoozed ? 'min from now' : 'minutes'}
                </option>
              ))}
            </select>
          </label>
          {snoozed && (
            <>
              <small role="status">
                Snoozed until{' '}
                {snoozedUntil.toLocaleTimeString([], {
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZoneName: 'short',
                })}
              </small>
              <button
                type="button"
                className="secondary"
                aria-label={`Resume motion alerts for ${preference.deviceName}`}
                onClick={() => onSnooze(0)}
              >
                End snooze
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
        </span>
        <Switch
          label={`Quiet hours for ${preference.deviceName}`}
          checked={Boolean(quietHours)}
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
          <span
            className={`notification-quiet-hours${invalid ? ' is-invalid' : ''}`}
          >
            <label className="notification-time-field">
              <span className="notification-time-caption" aria-hidden="true">
                From
              </span>
              <input
                aria-label={`Quiet hours start for ${preference.deviceName}`}
                type="time"
                value={quietHours.start}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? errorId : undefined}
                onChange={(event) => editTime('start', event.target.value)}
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
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? errorId : undefined}
                onChange={(event) => editTime('end', event.target.value)}
              />
            </label>
            {invalid && (
              <span role="alert" id={errorId}>
                {!quietHours.start || !quietHours.end
                  ? 'Not saved. Enter both times.'
                  : 'Not saved. Choose different start and end times.'}
              </span>
            )}
          </span>
        )}
        {(saved?.quietHours !== null || quietHours) && (
          <small className="notification-quiet-zone" role="status">
            {saved?.motionEnabled === false && 'Motion alerts off. '}
            {savedSchedule(saved?.quietHours, now)}
          </small>
        )}
      </span>
    </div>
  );
}
