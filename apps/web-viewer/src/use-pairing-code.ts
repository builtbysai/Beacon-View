import { useCallback, useEffect, useRef, useState } from 'react';

import { request } from './api';
import { friendlyError } from './friendly-errors';

interface PairingCodeState {
  code: string;
  /** The code ran out; a new one is needed. */
  expired: boolean;
  expiresAt: number;
  busy: boolean;
  error: string;
  /** "9:42" until it expires. */
  remaining: string;
  /** Creates a fresh one-time code (the old one stops mattering when it expires). */
  create: () => void;
  cancel: () => Promise<boolean>;
}

function revoke(id: string) {
  return request('/api/pairing-codes/' + encodeURIComponent(id), {
    method: 'DELETE',
    keepalive: true,
  });
}

/** A code is issued only by an explicit setup action. Server expiry remains
 * authoritative if the tab closes offline before cancellation can arrive. */
export function usePairingCode(): PairingCodeState {
  const active = useRef<string>('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (active.current) void revoke(active.current).catch(() => undefined);
    };
  }, []);
  const [code, setCode] = useState('');
  const [expiresAt, setExpiresAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const create = useCallback(() => {
    setBusy(true);
    setError('');
    request<{ id: string; code: string; expiresAt?: string }>(
      '/api/pairing-codes',
      {
        body: '{}',
        method: 'POST',
      },
    )
      .then((result) => {
        if (!mounted.current) {
          void revoke(result.id).catch(() => undefined);
          return;
        }
        active.current = result.id;
        setCode(result.code);
        setExpiresAt(
          result.expiresAt
            ? Date.parse(result.expiresAt)
            : Date.now() + 600_000,
        );
        setNow(Date.now());
      })
      .catch((caught: unknown) =>
        setError(
          friendlyError(
            caught,
            'A pairing code couldn’t be created. Try again.',
          ),
        ),
      )
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    if (!code) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [code]);

  async function cancel() {
    if (!active.current || busy) return false;
    setBusy(true);
    setError('');
    try {
      await revoke(active.current);
      active.current = '';
      setCode('');
      setExpiresAt(0);
      return true;
    } catch {
      setError('Could not cancel. The code may still work until it expires.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  const seconds = Math.max(0, Math.round((expiresAt - now) / 1_000));
  return {
    cancel,
    busy,
    code,
    create,
    error,
    expired: Boolean(code) && (!Number.isFinite(expiresAt) || seconds === 0),
    expiresAt,
    remaining: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
  };
}
