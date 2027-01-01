import { useEffect, useState, useRef } from 'react';
import { request } from './api';
import { SettingsCard } from './SettingsUI';
import { Switch } from './Switch';

const labels = {
  'camera-added': 'Camera added',
  'camera-removed': 'Camera removed',
  'member-removed': 'Household member removed',
  'guest-link': 'Guest link created',
  driveReminders: 'Google Drive reconnect reminders',
  driveRestored: 'Google Drive connection restored',
};
type Category = keyof typeof labels;
type Choices = Record<Category, boolean>;
const categories = Object.keys(labels) as Category[];

export function MailSettings() {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Category, boolean>>>({});
  const confirmed = useRef<Choices | null>(null);
  const pending = useRef(new Map<Category, Promise<void>>());
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    let current = true;
    void request<Choices>('/api/account/mail')
      .then((result) => {
        if (!current) return;
        if (!categories.every((key) => typeof result[key] === 'boolean'))
          throw new Error('Missing preferences');
        confirmed.current = { ...result };
        setChoices(result);
      })
      .catch(() => {
        if (current) setLoadError(true);
      });
    return () => {
      current = false;
      active.current = false;
    };
  }, []);

  function change(key: Category, next: boolean) {
    setChoices((previous) => previous && { ...previous, [key]: next });
    setErrors((previous) => ({ ...previous, [key]: false }));
    const prior = pending.current.get(key) ?? Promise.resolve();
    const save = prior.then(async () => {
      if (!active.current) return;
      try {
        await request('/api/account/mail', {
          method: 'PUT',
          body: JSON.stringify({ [key]: next }),
        });
        if (confirmed.current) confirmed.current[key] = next;
      } catch {
        if (pending.current.get(key) === save && active.current) {
          const before = confirmed.current![key];
          setChoices((previous) => previous && { ...previous, [key]: before });
          setErrors((previous) => ({ ...previous, [key]: true }));
        }
      } finally {
        if (pending.current.get(key) === save) pending.current.delete(key);
      }
    });
    pending.current.set(key, save);
  }

  return (
    <SettingsCard
      title="Email notifications"
      description="We always email you about account security and new household members."
    >
      {loadError ? (
        <p role="alert" className="settings-card-inline-message">
          Email settings could not be loaded.
        </p>
      ) : choices ? (
        categories.map((key) => (
          <label className="settings-row mail-choice" key={key}>
            <span className="settings-row-identity">
              <span>
                <strong>{labels[key]}</strong>
                {errors[key] && (
                  <span role="alert">Could not save. Try again.</span>
                )}
              </span>
            </span>
            <Switch
              checked={choices[key]}
              label={labels[key]}
              onChange={(next) => change(key, next)}
            />
          </label>
        ))
      ) : (
        <p role="status" className="settings-card-inline-message">
          Loading...
        </p>
      )}
    </SettingsCard>
  );
}
