import { useEffect, useState } from 'react';
import { ApiError, request } from './api';
import { ConfirmDialog } from './ConfirmDialog';
import { ModalDialog } from './ModalDialog';
import { passkeyError, registerPasskey, supportsPasskeys } from './passkeys';
import { ReauthenticationDialog } from './ReauthenticationDialog';
import { SettingsRow } from './SettingsUI';
import './PasskeySettings.css';

type Passkey = {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  backedUp: boolean;
};
type Action = { type: 'add'; label: string } | { type: 'remove'; id: string };

export function PasskeySettings({
  hasPassword,
  allowGoogle,
  onChanged,
}: {
  hasPassword: boolean;
  allowGoogle: boolean;
  onChanged: () => void;
}) {
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [label, setLabel] = useState('My passkey');
  const [addOpen, setAddOpen] = useState(false);
  const [remove, setRemove] = useState<Passkey | null>(null);
  const [reauth, setReauth] = useState<Action | null>(null);
  const supported = supportsPasskeys();
  async function refresh(signal?: AbortSignal) {
    setLoading(true);
    setLoadFailed(false);
    try {
      const response = await request<{ passkeys: Passkey[] }>(
        '/api/account/passkeys',
        signal ? { signal } : undefined,
      );
      if (!signal?.aborted) setKeys(response.passkeys);
    } catch {
      if (!signal?.aborted) setLoadFailed(true);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, []);
  async function run(action: Action, allowReauth = true) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (action.type === 'add') {
        await registerPasskey(action.label);
        setNotice('Passkey added.');
      } else {
        await request('/api/account/passkeys/revoke', {
          method: 'POST',
          body: JSON.stringify({ credentialId: action.id }),
        });
        setNotice('Passkey removed.');
      }
      await refresh();
      onChanged();
    } catch (caught) {
      if (allowReauth && caught instanceof ApiError && caught.status === 403)
        setReauth(action);
      else
        setError(
          action.type === 'add'
            ? passkeyError(caught)
            : 'The passkey could not be removed. Try again.',
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <SettingsRow
        title="Passkeys"
        description="Use your device's screen lock or a security key to sign in."
      >
        {supported && (
          <button
            className="btn secondary"
            type="button"
            disabled={busy || loading || loadFailed}
            onClick={() => {
              setLabel('My passkey');
              setAddOpen(true);
            }}
          >
            Add passkey
          </button>
        )}
      </SettingsRow>
      {!supported && (
        <p className="passkey-feedback">
          To add a passkey, open Beacon in a supported web browser.
        </p>
      )}
      {loading && <p role="status">Loading passkeys…</p>}
      {loadFailed && (
        <p className="passkey-feedback" role="alert">
          Passkeys could not be loaded.{' '}
          <button
            className="quiet-button"
            type="button"
            onClick={() => void refresh()}
          >
            Retry
          </button>
        </p>
      )}
      {!loading && !loadFailed && keys.length === 0 && (
        <p className="passkey-feedback">No passkeys added.</p>
      )}
      {!loadFailed &&
        keys.map((key) => (
          <SettingsRow
            key={key.id}
            title={key.label}
            description={`Added ${new Date(key.createdAt).toLocaleDateString()}${key.lastUsedAt ? ` · Last used ${new Date(key.lastUsedAt).toLocaleDateString()}` : ''}`}
          >
            <button
              className="quiet-button quiet-button-danger"
              type="button"
              disabled={busy}
              aria-label={`Remove passkey ${key.label}`}
              onClick={() => setRemove(key)}
            >
              Remove
            </button>
          </SettingsRow>
        ))}
      {notice && (
        <p className="passkey-feedback" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="passkey-feedback" role="alert">
          {error}
        </p>
      )}
      {addOpen && (
        <ModalDialog
          labelledBy="add-passkey-title"
          onDismiss={() => setAddOpen(false)}
        >
          <section className="confirm-modal">
            <div className="confirm-modal-header">
              <h2 id="add-passkey-title">Add a passkey</h2>
            </div>
            <form
              className="reauthentication-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!label.trim()) return;
                setAddOpen(false);
                void run({ type: 'add', label: label.trim() });
              }}
            >
              <label className="form-label" htmlFor="passkey-label">
                Name
              </label>
              <input
                id="passkey-label"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                required
                maxLength={80}
              />
              <div className="heading-actions confirm-modal-actions">
                <button
                  className="btn secondary"
                  type="button"
                  onClick={() => setAddOpen(false)}
                >
                  Cancel
                </button>
                <button
                  className="btn primary"
                  type="submit"
                  disabled={!label.trim()}
                >
                  Create passkey
                </button>
              </div>
            </form>
          </section>
        </ModalDialog>
      )}
      {remove && (
        <ConfirmDialog
          title="Remove passkey?"
          description="This passkey will no longer sign in to Beacon. Your other sign-in methods will still work."
          confirmLabel="Remove passkey"
          onCancel={() => setRemove(null)}
          onConfirm={() => {
            const id = remove.id;
            setRemove(null);
            void run({ type: 'remove', id });
          }}
        />
      )}
      {reauth && (
        <ReauthenticationDialog
          description="Confirm your identity before changing passkeys."
          hasPassword={hasPassword}
          allowGoogle={allowGoogle}
          allowPasskey={keys.length > 0}
          onCancel={() => setReauth(null)}
          onConfirmed={() => {
            const action = reauth;
            setReauth(null);
            void run(action, false);
          }}
        />
      )}
    </>
  );
}
