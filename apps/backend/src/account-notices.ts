// Emails the owner when something about the account or household changes, and keeps what was said so "This wasn't me"
// opens that change.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { NOTICES, noticeMail, type NoticeKind } from './account-mail.js';
import { askedFrom } from './asked-from.js';
import type { AppConfig } from './config.js';
import { deliverResendEmail } from './contact.js';
import type { HouseholdEventHub } from './household-events.js';
import type { SessionAuth } from './session-auth.js';
import type { SignalingHub } from './signaling.js';
import type { MilestoneStore } from './store.js';

export type Tell = (
  who: { userId: string } | { householdId: string },
  kind: NoticeKind,
  detail?: string[],
  /** The owner's browser. Left out when a camera asked. */
  request?: FastifyRequest,
) => Promise<void>;

export function createTell(
  store: MilestoneStore,
  config: Pick<AppConfig, 'RESEND_API_KEY' | 'RESEND_FROM' | 'WEB_ORIGIN'>,
  failed: (error: unknown) => void,
): Tell {
  // The change itself has already happened: nothing here may undo it, turn its answer into an error, or hold it back
  // while the mail provider answers.
  return async (who, kind, detail = [], request) => {
    try {
      const from = request
        ? askedFrom(request)
        : { browser: null, timeZone: null };
      const shown = detail.map((line) =>
        line.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 200),
      );
      const saved = await store.addAccountNotice({
        ...who,
        browser: from.browser,
        detail: shown,
        kind,
      });
      if (!saved || !config.RESEND_API_KEY || !config.RESEND_FROM) return;
      if ('optional' in NOTICES[kind] && saved.optionalMail !== true) return;
      void deliverResendEmail(config, {
        from: config.RESEND_FROM,
        to: saved.email,
        ...noticeMail(kind, {
          at: saved.at,
          detail: shown,
          from: { ...from, timeZone: from.timeZone ?? saved.timeZone },
          id: saved.id,
          origin: config.WEB_ORIGIN,
          to: saved.email,
        }),
      }).catch(failed);
    } catch (error) {
      failed(error);
    }
  };
}

const noticeParameterSchema = z.object({ noticeId: z.string().uuid() });
const mailChoiceSchema = z.union([
  z.strictObject({ optional: z.boolean() }),
  z
    .strictObject({
      'camera-added': z.boolean(),
      'camera-removed': z.boolean(),
      'member-removed': z.boolean(),
      'guest-link': z.boolean(),
      driveReminders: z.boolean(),
      driveRestored: z.boolean(),
    })
    .partial()
    .refine((value) => Object.keys(value).length > 0),
]);

export function registerAccountNoticeRoutes(
  app: FastifyInstance,
  dependencies: {
    auth: SessionAuth;
    householdEvents: HouseholdEventHub;
    signaling: SignalingHub;
    store: MilestoneStore;
  },
): void {
  const { auth, householdEvents, signaling, store } = dependencies;

  // Only for the account it belongs to: the id in an email is not a key to anything.
  app.get('/api/account/notices/:noticeId', async (request, reply) => {
    const session = await auth.authenticate(request, reply);
    if (!session) return;
    const parameters = noticeParameterSchema.safeParse(request.params);
    const notice = parameters.success
      ? await store.findAccountNotice(session.userId, parameters.data.noticeId)
      : null;
    if (!notice) return reply.code(404).send({ error: 'Notice unavailable' });
    return {
      at: notice.at.toISOString(),
      browser: notice.browser,
      detail: notice.detail,
      kind: notice.kind,
      title: NOTICES[notice.kind].title,
    };
  });

  app.get('/api/account/mail', async (request, reply) => {
    const session = await auth.authenticate(request, reply);
    if (!session) return;
    const choices = await store.mailPreferences(session.userId);
    return {
      optional:
        choices['camera-added'] &&
        choices['camera-removed'] &&
        choices['member-removed'] &&
        choices['guest-link'],
      ...choices,
    };
  });

  app.put('/api/account/mail', async (request, reply) => {
    const session = await auth.authenticateStateChange(request, reply);
    if (!session) return;
    const body = mailChoiceSchema.safeParse(request.body);
    if (!body.success)
      return reply.code(400).send({ error: 'Invalid email choice' });
    await store.setMailPreferences(session.userId, body.data);
    return reply.code(204).send();
  });

  app.post('/api/account/sessions/end-others', async (request, reply) => {
    const session = await auth.authenticateStateChange(request, reply);
    if (!session) return;
    const ended = await store.revokeAllSessions(session.userId, session.id);
    for (const sessionId of ended) {
      householdEvents.closeSession(
        sessionId,
        'Signed out from another browser',
      );
      signaling.disconnectSession(sessionId);
    }
    await store.audit({
      eventType: 'other_browser_sessions_revoked',
      householdId: session.householdId,
      ipAddress: request.ip,
      metadata: { count: String(ended.length) },
      success: true,
      userId: session.userId,
    });
    return { ended: ended.length };
  });
}
