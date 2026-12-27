import {
  invitationMail,
  operatorMail,
  type InvitationAccess,
} from './account-mail.js';
import type { AppConfig } from './config.js';

type ResendConfig = Pick<AppConfig, 'RESEND_API_KEY' | 'RESEND_FROM'>;

interface ResendMessage {
  from: string;
  replyTo?: string | undefined;
  subject: string;
  text: string;
  html: string;
  to: string;
}

/** Carries Resend's own error name/message so a delivery failure is
 * diagnosable from logs (e.g. an unverified sending domain rejecting the
 * recipient) without ever including the API key or message content. */
export class ResendDeliveryError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(`Resend request failed (${status}): ${reason}`);
    this.name = 'ResendDeliveryError';
  }
}

interface ContactMessage {
  email: string;
  message: string;
  name?: string | undefined;
  subject: string;
}

export async function deliverContactMessage(
  config: Pick<
    AppConfig,
    'CONTACT_EMAIL_TO' | 'RESEND_API_KEY' | 'RESEND_FROM' | 'WEB_ORIGIN'
  >,
  message: ContactMessage,
): Promise<void> {
  if (
    !config.CONTACT_EMAIL_TO ||
    !config.RESEND_API_KEY ||
    !config.RESEND_FROM
  ) {
    throw new Error('Contact delivery is unavailable');
  }
  await deliverResendEmail(config, {
    from: config.RESEND_FROM,
    replyTo: message.email,
    ...operatorMail({
      body: message.message,
      details: [
        ...(message.name ? [`Name: ${message.name}`] : []),
        `Email: ${message.email}`,
      ],
      origin: config.WEB_ORIGIN,
      subject: `[Beacon contact] ${message.subject}`,
      title: message.subject,
    }),
    to: config.CONTACT_EMAIL_TO,
  });
}

export async function deliverHouseholdInvitation(
  config: Pick<AppConfig, 'RESEND_API_KEY' | 'RESEND_FROM' | 'WEB_ORIGIN'>,
  invitation: {
    access: InvitationAccess;
    expiresAt: Date;
    /** Who sent it, so an unexpected invitation can be judged (V28). */
    invitedBy: string;
    timeZone: string | null;
    token: string;
    to: string;
  },
): Promise<void> {
  if (!config.RESEND_API_KEY || !config.RESEND_FROM)
    throw new Error('Invitation delivery is unavailable');
  await deliverResendEmail(config, {
    from: config.RESEND_FROM,
    to: invitation.to,
    ...invitationMail({ ...invitation, origin: config.WEB_ORIGIN }),
  });
}

/** To whoever runs this Beacon View: somebody says an invitation was unwanted. */
export async function deliverInvitationReport(
  config: Pick<
    AppConfig,
    'CONTACT_EMAIL_TO' | 'RESEND_API_KEY' | 'RESEND_FROM' | 'WEB_ORIGIN'
  >,
  report: { id: string; invitedBy: string },
): Promise<void> {
  if (!config.CONTACT_EMAIL_TO || !config.RESEND_FROM) return;
  await deliverResendEmail(config, {
    from: config.RESEND_FROM,
    to: config.CONTACT_EMAIL_TO,
    ...operatorMail({
      body: 'That household can no longer invite this person. If the same account keeps being reported, look at what it does.',
      details: [`Sent by ${report.invitedBy}`, `Invitation ${report.id}`],
      origin: config.WEB_ORIGIN,
      subject: 'Beacon View: an invitation was reported',
      title: 'An invitation was reported.',
    }),
  });
}

const EMAIL_REQUEST_TIMEOUT_MS = 10_000;

export async function deliverResendEmail(
  config: ResendConfig,
  message: ResendMessage,
): Promise<void> {
  if (!config.RESEND_API_KEY || !config.RESEND_FROM)
    throw new Error('Email delivery is unavailable');
  const response = await fetch('https://api.resend.com/emails', {
    body: JSON.stringify({
      from: message.from,
      ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      subject: message.subject,
      text: message.text,
      html: message.html,
      to: [message.to],
    }),
    headers: {
      Authorization: `Bearer ${config.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    method: 'POST',
    // A slow provider must not hold a request, or a background job, open.
    signal: AbortSignal.timeout(EMAIL_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      message?: string;
      name?: string;
    } | null;
    throw new ResendDeliveryError(
      response.status,
      body?.name ?? body?.message ?? 'unknown error',
    );
  }
}
