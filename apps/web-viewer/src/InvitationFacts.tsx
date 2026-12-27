import type { InvitationDetails } from './email-links';
import './NoticePage.css';

/** Who invites, what they give and until when: the same facts as the email. */
export function InvitationFacts({
  invitation,
}: {
  invitation: InvitationDetails;
}) {
  return (
    <ul className="notice-facts">
      <li>From {invitation.invitedBy}</li>
      <li>{invitation.access}</li>
      <li>
        Works once, until{' '}
        {new Date(invitation.expiresAt).toLocaleString([], {
          dateStyle: 'long',
          timeStyle: 'short',
        })}
      </li>
    </ul>
  );
}
