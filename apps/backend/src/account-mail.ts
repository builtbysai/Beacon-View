// What each Beacon View email says. The layout is statement-mail.ts.
import { dayAndTime, type AskedFrom } from './asked-from.js';
import { statementMail } from './statement-mail.js';

type Asked = { to: string; origin: string; from: AskedFrom };

/** An email somebody asked for by typing an address. */
export function requestedMail(
  kind: 'verify' | 'recover' | 'recover-google',
  mail: Asked & { token?: string; expiresAt?: Date },
) {
  const now = new Date();
  const zone = mail.from.timeZone;
  const details = [
    `Asked for ${dayAndTime(now, zone)}`,
    ...(mail.from.browser ? [`From ${mail.from.browser}`] : []),
  ];
  const footer = `Sent to ${mail.to} because someone entered this address on Beacon View.`;
  if (kind === 'recover-google')
    return statementMail({
      tone: 'go',
      subject: 'You sign in to Beacon View with Google',
      preview: 'This account has no password to reset.',
      title: 'You sign in with Google.',
      details,
      note: 'Someone asked to reset the password, but this account has none. If it was you, use Sign in with Google. If it wasn’t, ignore this email: nothing has changed.',
      action: { label: 'Sign in', url: `${mail.origin}/` },
      origin: mail.origin,
      footer,
    });
  if (!mail.token || !mail.expiresAt) throw new Error('Missing email link');
  const until = dayAndTime(mail.expiresAt, zone);
  const says = {
    verify: {
      subject: 'Confirm your email for Beacon View',
      title: 'Confirm your email.',
      label: 'Confirm email',
      note: 'This finishes creating your account. If you didn’t sign up, ignore this email and nothing is confirmed.',
      path: '/account/verify-email',
    },
    recover: {
      subject: 'Reset your Beacon View password',
      title: 'Choose a new password.',
      label: 'Reset password',
      note: 'If you didn’t ask for this, ignore this email. Your password has not changed.',
      path: '/account/reset-password',
    },
  }[kind];
  return statementMail({
    tone: 'go',
    subject: says.subject,
    preview: `Works once, until ${until}.`,
    title: says.title,
    details: [...details, `Works once, until ${until}`],
    note: says.note,
    action: {
      label: says.label,
      url: `${mail.origin}${says.path}?token=${encodeURIComponent(mail.token)}`,
    },
    origin: mail.origin,
    footer,
  });
}

export type InvitationAccess = {
  role: string;
  cameraScope: string;
  cameraCount: number;
  canListen: boolean;
  canTalk: boolean;
  canFlip: boolean;
  canPause: boolean;
};

/** What an invitation gives, in one sentence. Camera names are not said: the person has not joined yet. */
export function accessGranted(access: InvitationAccess): string {
  if (access.role === 'admin')
    return 'See every camera, change settings and invite people';
  if (access.role === 'guest')
    return 'See only the cameras you are given after you join';
  const cameras =
    access.cameraScope === 'all'
      ? 'every camera'
      : `${access.cameraCount} ${access.cameraCount === 1 ? 'camera' : 'cameras'}`;
  const also = [
    access.canListen && 'listen',
    access.canTalk && 'talk',
    access.canFlip && 'flip the camera',
    access.canPause && 'pause cameras',
  ].filter((item): item is string => Boolean(item));
  return `See ${cameras}${also.length ? `. Also: ${also.join(', ')}` : ''}`;
}

export function invitationMail(mail: {
  to: string;
  origin: string;
  invitedBy: string;
  access: InvitationAccess;
  token: string;
  expiresAt: Date;
  timeZone: string | null;
}) {
  const until = dayAndTime(mail.expiresAt, mail.timeZone);
  const link = `${mail.origin}/join?token=${encodeURIComponent(mail.token)}`;
  return statementMail({
    tone: 'go',
    subject: `${mail.invitedBy} invited you to their Beacon View cameras`,
    preview: `${accessGranted(mail.access)}. Until ${until}.`,
    title: 'You’re invited to see someone’s cameras.',
    details: [
      `From ${mail.invitedBy}`,
      accessGranted(mail.access),
      ...(mail.access.role === 'guest' ? ['Access ends when this does'] : []),
      `Works once, until ${until}`,
    ],
    note: `Nothing is shared until you accept. You can also paste this code in Settings, Household sharing: ${mail.token}`,
    action: { label: 'Review invitation', url: link },
    second: {
      label: 'Decline or report',
      url: `${link}&answer=decline`,
      why: 'You don’t need an account to do this.',
    },
    origin: mail.origin,
    footer: `Sent to ${mail.to} because ${mail.invitedBy} entered this address on Beacon View.`,
  });
}

/** Changes the owner hears about. Those marked optional can be switched off in Settings; the rest always go out. */
export const NOTICES = {
  'password-changed': {
    title: 'Your password was changed.',
    subject: 'Your Beacon View password was changed',
    note: 'Every browser was signed out. If you changed it, there is nothing to do.',
  },
  'password-added': {
    title: 'A password was added.',
    subject: 'A password was added to your Beacon View account',
    note: 'It can now be used to sign in, as well as Google. If you added it, there is nothing to do.',
  },
  'google-linked': {
    title: 'Google sign-in was connected.',
    subject: 'Google sign-in was connected to your Beacon View account',
    note: 'That Google account can now sign in. If you connected it, there is nothing to do.',
  },
  'passkey-added': {
    title: 'A passkey was added.',
    subject: 'A passkey was added to your Beacon View account',
    note: 'If you do not recognize this change, sign in using your existing method and remove the unfamiliar passkey in Settings.',
  },
  'passkey-removed': {
    title: 'A passkey was removed.',
    subject: 'A passkey was removed from your Beacon View account',
    note: 'That passkey can no longer sign in. Your other sign-in methods are unchanged.',
  },
  'new-browser': {
    title: 'A new browser signed in.',
    subject: 'A new browser signed in to Beacon View',
    note: 'It can see your cameras. If this was you, there is nothing to do.',
  },
  'member-joined': {
    title: 'Someone joined your household.',
    subject: 'Someone joined your Beacon View household',
    note: 'If you know them, there is nothing to do.',
  },
  'member-removed': {
    title: 'Someone was removed from your household.',
    subject: 'Someone was removed from your Beacon View household',
    note: 'They can no longer see your cameras.',
    optional: true,
  },
  'guest-link': {
    title: 'A guest link was made.',
    subject: 'A guest link to your cameras was made',
    note: 'Anyone who has the link can see those cameras until it ends.',
    optional: true,
  },
  'camera-added': {
    title: 'A camera was added.',
    subject: 'A camera was added to Beacon View',
    note: 'If you added it, there is nothing to do.',
    optional: true,
  },
  'camera-removed': {
    title: 'A camera was removed.',
    subject: 'A camera was removed from Beacon View',
    note: 'It no longer streams or records to your household.',
    optional: true,
  },
} as const satisfies Record<
  string,
  { title: string; subject: string; note: string; optional?: true }
>;
export type NoticeKind = keyof typeof NOTICES;

export function noticeMail(
  kind: NoticeKind,
  mail: Asked & { id: string; at: Date; detail: string[] },
) {
  const says = NOTICES[kind];
  const at = dayAndTime(mail.at, mail.from.timeZone);
  const optional = 'optional' in says;
  return statementMail({
    tone: optional ? 'go' : 'alert',
    subject: says.subject,
    preview: [...mail.detail, mail.from.browser, at].filter(Boolean).join(', '),
    title: says.title,
    details: [
      ...mail.detail,
      ...(mail.from.browser ? [`From ${mail.from.browser}`] : []),
      at,
    ],
    note: says.note,
    action: { label: 'Review activity', url: `${mail.origin}/events` },
    second: {
      label: 'This wasn’t me',
      url: `${mail.origin}/account/notice?id=${mail.id}`,
      why: 'Opens this change after you sign in, and helps you secure your account.',
    },
    origin: mail.origin,
    footer: `Sent to ${mail.to} about your Beacon View account.${optional ? ' You can switch these off in Settings.' : ''}`,
  });
}

export function accountDeletedMail(mail: Asked) {
  return statementMail({
    tone: 'alert',
    subject: 'Your Beacon View account was deleted',
    preview: 'Your cameras, household and data are gone.',
    title: 'Your account was deleted.',
    details: [
      ...(mail.from.browser ? [`From ${mail.from.browser}`] : []),
      dayAndTime(new Date(), mail.from.timeZone),
    ],
    note: 'The account, its household and its cameras are gone and cannot be brought back. If this wasn’t you, someone may be able to read your email: change that password first.',
    action: { label: 'Contact us', url: `${mail.origin}/contact` },
    origin: mail.origin,
    footer: `Sent to ${mail.to}, the address of the deleted account.`,
  });
}

export function driveExpiredMail(mail: {
  to: string;
  origin: string;
  timeZone: string | null;
  expiredAt: Date;
  lastClipAt: Date | null;
  /** Reminders still to come after this one. */
  remaining: number;
}) {
  return statementMail({
    tone: 'warn',
    subject: 'New clips are not being saved',
    preview: 'Google Drive needs to be connected again.',
    title: 'New clips are not being saved.',
    details: [
      `Google Drive stopped accepting Beacon View ${dayAndTime(mail.expiredAt, mail.timeZone)}`,
      mail.lastClipAt
        ? `Last clip saved ${dayAndTime(mail.lastClipAt, mail.timeZone)}`
        : 'No clip has been saved yet',
      'Live view still works. Clips already saved stay in your Drive.',
    ],
    note: `This happens when access is removed in your Google account, your Google password changes, or the connection is not used for six months. ${mail.remaining > 0 ? 'Reminders stop when you reconnect.' : 'This is the last reminder.'}`,
    action: {
      label: 'Reconnect Drive',
      url: `${mail.origin}/settings?section=data`,
    },
    origin: mail.origin,
    footer: `Sent to ${mail.to} because Beacon View saves clips to your Google Drive.`,
  });
}

export function driveBackMail(mail: {
  to: string;
  origin: string;
  timeZone: string | null;
}) {
  return statementMail({
    tone: 'go',
    subject: 'Clips are being saved again',
    preview: 'Google Drive is connected.',
    title: 'Clips are being saved again.',
    details: [
      `Google Drive connected ${dayAndTime(new Date(), mail.timeZone)}`,
    ],
    note: 'There is nothing to do.',
    action: { label: 'See recordings', url: `${mail.origin}/events` },
    origin: mail.origin,
    footer: `Sent to ${mail.to} because Beacon View saves clips to your Google Drive.`,
  });
}

/** To whoever runs this Beacon View, not to a customer. */
export function operatorMail(mail: {
  origin: string;
  subject: string;
  title: string;
  details: string[];
  body: string;
}) {
  return statementMail({
    tone: 'go',
    subject: mail.subject,
    preview: mail.body.slice(0, 120),
    title: mail.title,
    details: mail.details,
    note: mail.body,
    origin: mail.origin,
    footer: 'Sent because you look after this Beacon View.',
  });
}
