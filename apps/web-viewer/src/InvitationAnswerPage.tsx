import { useEffect, useState } from 'react';
import { request } from './api';
import { friendlyError } from './friendly-errors';
import { EditorialHeader } from './EditorialHeader';
import type { InvitationDetails } from './email-links';
import { InvitationFacts } from './InvitationFacts';

/**
 * "Decline or report" in an invitation email. Needs no account: whoever has the emailed link may say no. Opening it only
 * shows the invitation; each answer waits for a press.
 */
export function InvitationAnswerPage() {
  const [token] = useState(() =>
    new URLSearchParams(window.location.search).get('token'),
  );
  const [invitation, setInvitation] = useState<InvitationDetails | null>(null);
  const [state, setState] = useState<
    'loading' | 'ready' | 'busy' | 'declined' | 'reported' | 'gone'
  >(token ? 'loading' : 'gone');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return;
    let active = true;
    void request<InvitationDetails>('/api/household/invitations/preview', {
      body: JSON.stringify({ token }),
      method: 'POST',
    })
      .then((result) => {
        if (!active) return;
        setInvitation(result);
        setState('ready');
      })
      .catch(() => {
        if (active) setState('gone');
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function answer(report: boolean) {
    setState('busy');
    setError('');
    try {
      await request<void>('/api/household/invitations/decline', {
        body: JSON.stringify({ report, token }),
        method: 'POST',
      });
      setState(report ? 'reported' : 'declined');
    } catch (caught) {
      setError(friendlyError(caught, 'That didn’t work. Try again.'));
      setState('ready');
    }
  }

  const title = {
    loading: 'Opening the invitation…',
    ready: 'Decline this invitation?',
    busy: 'Decline this invitation?',
    declined: 'Invitation declined.',
    reported: 'Invitation declined and reported.',
    gone: 'That invitation is no longer open.',
  }[state];
  return (
    <div className="public-editorial">
      <EditorialHeader />
      <main className="editorial-status-shell">
        <section className="trust-page" aria-labelledby="invitation-title">
          <img
            className="ed-pair-icon"
            src="/icons/icon-192.png"
            alt=""
            width={64}
            height={64}
          />

          <h1 id="invitation-title">{title}</h1>
          {state === 'gone' && (
            <p className="trust-lead">
              It was already answered, cancelled or has expired. There is
              nothing to do.
            </p>
          )}
          {state === 'declined' && (
            <p className="trust-lead">Nothing was shared with you.</p>
          )}
          {state === 'reported' && (
            <p className="trust-lead">
              That household can’t invite you again. The person who runs this
              Beacon View was told.
            </p>
          )}
          {(state === 'gone' ||
            state === 'declined' ||
            state === 'reported') && (
            <a className="btn-primary w-full" href="/">
              Return to Beacon
            </a>
          )}
          {invitation && (state === 'ready' || state === 'busy') && (
            <>
              <InvitationFacts invitation={invitation} />
              {error && <p role="alert">{error}</p>}
              <button
                className="btn-primary w-full mt-4"
                disabled={state === 'busy'}
                onClick={() => void answer(false)}
                type="button"
              >
                Decline
              </button>
              <button
                className="btn-secondary w-full mt-4"
                disabled={state === 'busy'}
                onClick={() => void answer(true)}
                type="button"
              >
                Decline and report
              </button>
              <p className="pair-link-note">
                Reporting also stops this household from inviting you again.
              </p>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
