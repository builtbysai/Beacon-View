import { useState } from 'react';
import { request } from './api';
import { Brand } from './Icon';

/**
 * Waits for a press: mail scanners open links, and must not verify an account
 * somebody else made with this address.
 */
export function VerifyEmailPage() {
  const [token] = useState(() =>
    new URLSearchParams(window.location.search).get('token'),
  );
  const [state, setState] = useState<
    'ready' | 'pending' | 'confirmed' | 'failed'
  >(token ? 'ready' : 'failed');

  async function confirm() {
    setState('pending');
    try {
      await request<void>('/api/account/email/verify/confirm', {
        body: JSON.stringify({ token }),
        method: 'POST',
      });
      setState('confirmed');
    } catch {
      setState('failed');
    }
  }

  return (
    <main className="shell trust-shell pair-link-shell">
      <section className="trust-page" aria-labelledby="verify-email-title">
        <a className="trust-brand" href="/" aria-label="Beacon View home">
          <Brand />
        </a>
        <p className="eyebrow">Account</p>
        <h1 id="verify-email-title">
          {(state === 'ready' || state === 'pending') && 'Verify your email.'}
          {state === 'confirmed' && 'Email verified.'}
          {state === 'failed' && 'That link is no longer valid.'}
        </h1>
        <p className="trust-lead" role="status">
          {(state === 'ready' || state === 'pending') &&
            'Only do this if you made this Beacon View account.'}
          {state === 'confirmed' &&
            'You can sign in now. This address can also be used to recover your account.'}
          {state === 'failed' &&
            'Verification links expire after 24 hours and can only be used once. Try signing in and we will send you a new one.'}
        </p>
        {state === 'ready' || state === 'pending' ? (
          <button
            className="btn-primary w-full mt-4"
            disabled={state === 'pending'}
            onClick={() => void confirm()}
            type="button"
          >
            {state === 'pending' ? 'Verifying…' : 'Verify email'}
          </button>
        ) : (
          <a className="secondary button-link" href="/">
            Go to Beacon
          </a>
        )}
      </section>
    </main>
  );
}
