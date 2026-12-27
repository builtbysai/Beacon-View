/** Where links in Beacon View's emails lead (ADR 0126). None of them does anything until a person presses something. */

export interface InvitationDetails {
  access: string;
  expiresAt: string;
  invitedBy: string;
  invitedEmail: string;
}

const PENDING_NOTICE_KEY = 'beacon_pending_notice';

/** The change "This wasn't me" is about. Kept while signing in, which may leave this address. */
export function pendingNotice(): string | null {
  try {
    if (window.location.pathname === '/account/notice') {
      const id = new URLSearchParams(window.location.search).get('id');
      if (id && /^[0-9a-f-]{36}$/i.test(id))
        window.sessionStorage.setItem(PENDING_NOTICE_KEY, id);
    }
    return window.sessionStorage.getItem(PENDING_NOTICE_KEY);
  } catch {
    return null;
  }
}

export function forgetPendingNotice(): void {
  try {
    window.sessionStorage.removeItem(PENDING_NOTICE_KEY);
  } catch {
    /* It would only open once more. */
  }
}

/** "Decline or report" in an invitation. */
export function answeringInvitation(): boolean {
  return (
    window.location.pathname === '/join' &&
    new URLSearchParams(window.location.search).get('answer') === 'decline'
  );
}
