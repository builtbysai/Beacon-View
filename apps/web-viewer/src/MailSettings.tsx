import { useEffect, useState } from 'react';
import { request } from './api';
import { friendlyError } from './friendly-errors';
import { SettingsRow } from './SettingsUI';
import { Switch } from './Switch';

/** Emails that are not about signing in. The rest always go out. */
export function MailSettings() {
  const [optional, setOptional] = useState<boolean | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void request<{ optional: boolean }>('/api/account/mail')
      .then((result) => {
        if (active) setOptional(result.optional);
      })
      .catch(() => {
        if (active) setError('This setting couldn’t be loaded.');
      });
    return () => {
      active = false;
    };
  }, []);

  async function change(next: boolean) {
    const before = optional;
    setOptional(next);
    setError('');
    try {
      await request('/api/account/mail', {
        body: JSON.stringify({ optional: next }),
        method: 'PUT',
      });
    } catch (caught) {
      setOptional(before);
      setError(friendlyError(caught, 'That wasn’t saved. Try again.'));
    }
  }

  return (
    <div className="settings-card">
      <SettingsRow
        title="Household emails"
        description="When a camera is added or removed, someone is removed, or a guest link is made. Changes to how you sign in, and people joining, are always emailed."
      >
        <Switch
          checked={optional ?? true}
          disabled={optional === null}
          label="Household emails"
          onChange={(next) => void change(next)}
        />
      </SettingsRow>
      {error && (
        <p role="alert" className="settings-card-inline-message">
          {error}
        </p>
      )}
    </div>
  );
}
