import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppConfig } from './config.js';
import { BROWSER_CAMERA_COOKIE } from './enrollment-routes.js';
import { PostgresReverseClaims } from './postgres-reverse-claims.js';
import type { RateLimiter } from './rate-limit.js';
import type { SessionAuth } from './session-auth.js';

const id = z.string().uuid();
const installationId = id.transform((value) => value.toLowerCase());
const verification = z.object({ id, proof: z.string().regex(/^[\w-]{43}$/) });
const command = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('create'),
      installationId,
      minutes: z.union([z.literal(5), z.literal(10), z.literal(15)]).optional(),
      previous: verification.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('request'),
      code: z
        .string()
        .trim()
        .regex(/^[a-zA-Z0-9]{10}$/),
      name: z.string().trim().min(1).max(100),
    })
    .strict(),
  z.object({ action: z.literal('account-status'), id }).strict(),
  z.object({ action: z.literal('withdraw'), id }).strict(),
  verification
    .extend({ action: z.enum(['status', 'reject', 'cancel']), installationId })
    .strict(),
  verification
    .extend({
      action: z.literal('approve'),
      installationId,
      match: z.string().regex(/^[A-F0-9]{8}$/),
    })
    .strict(),
]);

export function registerReverseRoutes(
  app: FastifyInstance,
  pool: Pool,
  config: AppConfig,
  auth: SessionAuth,
  limiter: RateLimiter,
) {
  const claims = new PostgresReverseClaims(pool);
  app.post('/api/browser-devices/claims', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const deny = () => reply.code(404).send({ error: 'Pairing unavailable' });
    const limit = () => reply.code(429).send({ error: 'Too many requests' });
    if (
      request.headers.origin !== config.WEB_ORIGIN ||
      !request.headers['content-type']?.startsWith('application/json')
    )
      return reply.code(403).send({ error: 'Same-origin JSON required' });
    const parsed = command.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'Invalid pairing request' });
    const data = parsed.data;
    const poll = data.action === 'status' || data.action === 'account-status';
    if (
      !limiter.take(
        'claim:' + request.ip + ':' + (poll ? 'poll' : data.action),
        poll ? 180 : 20,
        poll ? 60000 : 900000,
      )
    )
      return limit();
    if (data.action === 'create') {
      try {
        const { id, expiresAt, code, proof } = await claims.create(
          data.installationId,
          data.minutes,
          data.previous,
        );
        return reply.code(201).send({ id, expiresAt, code, proof });
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === 'Pairing already pending'
        )
          return deny();
        throw error;
      }
    }
    if (
      data.action === 'request' ||
      data.action === 'account-status' ||
      data.action === 'withdraw'
    ) {
      const session = await auth.authenticateHouseholdAdminStateChange(
        request,
        reply,
      );
      if (!session) return;
      const principal = {
        requesterId: session.userId,
        householdId: session.householdId,
      };
      if (data.action === 'withdraw') {
        if (!(await claims.withdraw({ ...principal, id: data.id })))
          return deny();
        return reply.code(204).send();
      }
      if (data.action === 'account-status')
        return (await claims.status({ ...principal, id: data.id })) ?? deny();
      if (!limiter.take('claim-request:' + session.userId, 10, 900000))
        return limit();
      const claimId = await claims.request(data.code.toUpperCase(), {
        ...principal,
        name: data.name,
        sourceKey: 'browser:default',
      });
      if (!claimId) return deny();
      return { id: claimId };
    }
    if (data.action === 'status') return (await claims.status(data)) ?? deny();
    if (data.action === 'approve') {
      const grant = await claims.confirm({ ...data, ipAddress: request.ip });
      if (!grant) return deny();
      reply.setCookie(BROWSER_CAMERA_COOKIE, grant.credential, {
        httpOnly: true,
        path: '/api',
        sameSite: 'strict',
        secure: config.NODE_ENV === 'production',
      });
      return { deviceId: grant.deviceId, cameraId: grant.cameraId };
    }
    if (!(await claims.end(data, data.action))) return deny();
    return reply.code(204).send();
  });
}
