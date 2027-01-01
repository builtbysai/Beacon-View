import { PairingCodeScanner } from './PairingCodeScanner';
import { browserCodeFromScan, forgetScan, pendingScan } from './claim-intent';
import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { ApiError, request } from './api';
import { pairingTime } from './pairing-time';
import './ReversePairing.css';

type Pending = {
  id: string;
  code: string;
  proof: string;
  expiresAt: string;
  installationId: string;
};
type Status = {
  state: 'pending' | 'requested' | 'claimed';
  household: string | null;
  name: string | null;
  match: string | null;
  expiresAt: string;
};
function send<T>(body: object) {
  return request<T>('/api/browser-devices/claims', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
function verification({ id, proof, installationId }: Pending) {
  return { id, proof, installationId };
}
function ClaimExpiry({ expiresAt }: { expiresAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const time = pairingTime(Date.parse(expiresAt), Math.max(now, Date.now()));
  return <span role="timer">Expires in {time.remaining}</span>;
}

function useClaim(local: Pending | null, id: string | undefined) {
  const [status, setStatus] = useState<Status | null>(null);
  const [notice, setNotice] = useState('');
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    setEnded(false);
    setStatus(null);
    setNotice('');
    if (!id) return;
    let closed = false;
    let timer: number;
    let deadline: number;
    function expire() {
      closed = true;
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
      setStatus(null);
      setEnded(true);
      setNotice('Pairing ended. Start again with a new code.');
    }
    function scheduleExpiry(value: string) {
      window.clearTimeout(deadline);
      const remaining = Date.parse(value) - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0) {
        expire();
        return;
      }
      deadline = window.setTimeout(expire, remaining);
    }
    if (local) scheduleExpiry(local.expiresAt);
    async function poll() {
      if (closed) return;
      try {
        const next = await send<Status>(
          local
            ? { action: 'status', ...verification(local) }
            : { action: 'account-status', id },
        );
        if (closed) return;
        scheduleExpiry(next.expiresAt);
        if (closed) return;
        setStatus(next);
        setNotice('');
        if (next.state === 'claimed') return;
      } catch (e) {
        if (closed) return;
        if (e instanceof ApiError && e.status === 404) {
          expire();
          return;
        }
        setNotice('Connection interrupted. Retrying...');
      }
      timer = window.setTimeout(() => void poll(), 3000);
    }
    void poll();
    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
    };
  }, [local, id]);
  return { status, notice, ended };
}
const key = 'beacon.pending.browser.v1';
export function savedBrowserClaim(): Pending | null {
  try {
    const item: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      !item ||
      typeof item !== 'object' ||
      !('expiresAt' in item) ||
      typeof item.expiresAt !== 'string' ||
      !('id' in item) ||
      typeof item.id !== 'string' ||
      !('installationId' in item) ||
      typeof item.installationId !== 'string' ||
      !('proof' in item) ||
      typeof item.proof !== 'string' ||
      !('code' in item) ||
      typeof item.code !== 'string' ||
      !/^[A-Z0-9]{10}$/.test(item.code)
    )
      return null;
    return Date.parse(item.expiresAt) > Date.now()
      ? {
          expiresAt: item.expiresAt,
          id: item.id,
          installationId: item.installationId,
          code: item.code,
          proof: item.proof,
        }
      : null;
  } catch {
    return null;
  }
}
function clearPending() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* Enrollment state is already settled on the server. */
  }
}
export function CameraClaim({
  installationId,
  onPending,
  onPaired,
}: {
  installationId: () => string;
  onPending?: (pending: boolean) => void;
  onPaired: (name: string) => void;
}) {
  const [local, setLocal] = useState<Pending | null>(savedBrowserClaim);
  const [minutes, setMinutes] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { status, notice, ended } = useClaim(local, local?.id);
  async function act(action: 'create' | 'approve' | 'reject' | 'cancel') {
    if (action === 'create') onPending?.(true);
    setBusy(true);
    setError('');
    try {
      if (action === 'create') {
        const installation = installationId();
        sessionStorage.setItem(key + '-check', '1');
        sessionStorage.removeItem(key + '-check');
        const result = await send<Omit<Pending, 'installationId'>>({
          action,
          installationId: installation,
          minutes,
          previous: local ? { id: local.id, proof: local.proof } : undefined,
        });
        const next = { ...result, installationId: installation };
        setLocal(next);
        try {
          sessionStorage.setItem(key, JSON.stringify(next));
        } catch {
          setError(
            'Keep this tab open. This browser cannot save pairing progress for a reload.',
          );
        }
        return;
      }
      if (!local) return;
      await send({
        ...verification(local),
        action,
        match: action === 'approve' ? status?.match : undefined,
      });
      setLocal(null);
      onPending?.(false);
      clearPending();
      if (action === 'approve') onPaired(status?.name ?? 'Browser camera');
    } catch {
      if (!local) onPending?.(false);
      setError(
        'Could not finish pairing. Check browser storage and your connection, then try again.',
      );
    } finally {
      setBusy(false);
    }
  }
  const link = new URL('/camera-mode', window.location.origin);
  if (local) link.hash = 'beacon-claim-v1=' + local.code;
  return (
    <div className="local-hint">
      {!local ? (
        <>
          <label>
            Code lifetime{' '}
            <select
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            >
              {[5, 10, 15].map((m) => (
                <option key={m} value={m}>
                  {m} minutes
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={() => void act('create')}
          >
            Show pairing code
          </button>
        </>
      ) : (
        <>
          {status?.state === 'requested' ? (
            <>
              <p>
                Pair <strong>{status.name}</strong> with{' '}
                <strong>{status.household}</strong>?
              </p>
              <p>
                Check that the other screen shows{' '}
                <strong>{status.match}</strong>. Only approve a request you
                recognize.
              </p>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !!notice}
                onClick={() => void act('approve')}
              >
                Approve pairing
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => void act('reject')}
              >
                Reject
              </button>
            </>
          ) : status?.state === 'claimed' ? (
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void act('approve')}
            >
              Finish pairing
            </button>
          ) : (
            !notice && (
              <>
                <p>
                  Scan with your signed-in phone or enter this code under Add a
                  device.
                </p>
                <QRCodeSVG
                  value={link.href}
                  size={156}
                  level="M"
                  marginSize={4}
                  aria-label="Pair this browser"
                />
                <strong className="add-device-code-value">{local.code}</strong>
                <p>
                  <ClaimExpiry
                    expiresAt={status?.expiresAt ?? local.expiresAt}
                  />
                  . Camera and microphone stay off.
                </p>
              </>
            )
          )}
          {status?.state === 'requested' && !notice && (
            <p>
              <ClaimExpiry expiresAt={status.expiresAt} />
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {status?.state !== 'claimed' && (
            <button
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => void act('create')}
            >
              New code
            </button>
          )}
          <button
            type="button"
            className="btn secondary"
            disabled={busy}
            onClick={() => {
              if (ended || status?.state === 'claimed') {
                clearPending();
                setLocal(null);
                onPending?.(false);
              } else void act('cancel');
            }}
          >
            {status?.state === 'claimed' ? 'Dismiss' : 'Cancel'}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function AccountClaim({
  onOpenChange,
}: { onOpenChange?: (open: boolean) => void } = {}) {
  const [code, setCode] = useState(
    () =>
      /^#beacon-claim-v1=([A-Z0-9]{10})$/.exec(window.location.hash)?.[1] ??
      pendingScan(),
  );
  const [open, setOpen] = useState(!!code);
  const [scanning, setScanning] = useState(false);
  const [name, setName] = useState('');
  const [id, setId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { status, notice, ended } = useClaim(null, id);
  useEffect(() => {
    forgetScan();
    if (window.location.hash.startsWith('#beacon-claim-v1='))
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname,
      );
  }, []);
  if (id)
    return (
      <section className="claim-progress" role="status">
        {notice ||
          (status?.state === 'claimed' ? (
            'Paired. Start Camera Mode on the other device.'
          ) : status?.match ? (
            <p>
              Check <strong>{status.match}</strong> on {status.name} before
              approving there for {status.household}.
            </p>
          ) : (
            'Waiting for the camera browser...'
          ))}
        {status && status.state !== 'claimed' && !notice && (
          <p>
            <ClaimExpiry expiresAt={status.expiresAt} />
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={() =>
            void (async () => {
              if (!ended && status?.state !== 'claimed') {
                setBusy(true);
                try {
                  await send({ action: 'withdraw', id });
                } catch {
                  setError(
                    'Could not confirm cancellation. Check the camera before leaving.',
                  );
                  return;
                } finally {
                  setBusy(false);
                }
              }
              setError('');
              setOpen(false);
              onOpenChange?.(false);
              setId(undefined);
              setCode('');
              setName('');
            })()
          }
        >
          {ended || status?.state === 'claimed' ? 'Done' : 'Cancel request'}
        </button>
      </section>
    );
  function choose(scan: boolean) {
    setScanning(scan);
    setOpen(true);
    onOpenChange?.(true);
  }
  function back() {
    setScanning(false);
    setOpen(false);
    setCode('');
    setName('');
    setError('');
    onOpenChange?.(false);
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim() || !/^[A-Z0-9]{10}$/.test(code)) return;
    setBusy(true);
    setError('');
    try {
      const result = await send<{ id: string }>({
        action: 'request',
        name: name.trim(),
        code,
      });
      setId(result.id);
    } catch {
      setError('Check the code and your household pairing permissions.');
    } finally {
      setBusy(false);
    }
  }
  if (!open)
    return (
      <section className="add-device-method">
        <button
          type="button"
          className="add-device-choice"
          aria-label="Scan QR code"
          aria-describedby="scan-code-description"
          onClick={() => choose(true)}
        >
          <span className="add-device-choice-copy">
            <strong>Scan QR code</strong>
            <span id="scan-code-description">
              The camera is displaying its own code.
            </span>
          </span>
          <span className="add-device-chevron" aria-hidden="true">
            ›
          </span>
        </button>
        <button
          type="button"
          className="add-device-text-action add-device-method-link"
          onClick={() => choose(false)}
        >
          Enter camera code
        </button>
      </section>
    );
  return (
    <section className="claim-enrollment">
      <button
        type="button"
        className="add-device-back"
        disabled={busy}
        onClick={back}
      >
        <span aria-hidden="true">←</span> Back to methods
      </button>
      {scanning ? (
        <PairingCodeScanner
          parse={browserCodeFromScan}
          closeLabel="Enter code instead"
          onClose={() => setScanning(false)}
          onCode={(value) => {
            setCode(value);
            setScanning(false);
            setError('');
          }}
        />
      ) : (
        <form className="claim-form" onSubmit={(event) => void submit(event)}>
          <label htmlFor="claim-code">Camera code</label>
          <input
            id="claim-code"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="10-character code"
            maxLength={10}
            value={code}
            disabled={busy}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <button
            className="add-device-text-action claim-scan-link"
            type="button"
            disabled={busy}
            onClick={() => setScanning(true)}
          >
            Scan QR code instead
          </button>
          <label htmlFor="claim-name">Camera name</label>
          <input
            id="claim-name"
            placeholder="e.g. Front door"
            maxLength={100}
            autoComplete="off"
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="claim-hint">
            Confirm the request on the camera before it can connect.
          </p>
          <button
            type="submit"
            className="btn primary"
            disabled={busy || !name.trim() || !/^[A-Z0-9]{10}$/.test(code)}
          >
            {busy ? 'Requesting…' : 'Request pairing'}
          </button>
          {error && <p role="alert">{error}</p>}
        </form>
      )}
    </section>
  );
}
