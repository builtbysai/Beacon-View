import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Tell } from './account-notices.js';
import type { AppConfig } from './config.js';
import type { CeremonyBinding } from './postgres-passkey-repository.js';
import type { RateLimiter } from './rate-limit.js';
import { generateToken, hashSecret } from './security.js';
import type { SessionAuth } from './session-auth.js';
import type { MilestoneStore, SessionRecord } from './store.js';

const MINUTE = 60_000;
const MAX_BODY = 64 * 1024;
const FRESH_AUTH = 10 * MINUTE;
const canonicalBase64 = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+$/u)
    .refine(
      (value) =>
        Buffer.from(value, 'base64url').toString('base64url') === value,
    );
const credentialId = canonicalBase64(1400);
const token = canonicalBase64(128);
const credentialBase = z.object({
  id: credentialId,
  rawId: credentialId,
  type: z.literal('public-key'),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults: z.object({}).passthrough(),
});
const registration = z.object({
  ceremony: token,
  label: z.string().trim().min(1).max(80),
  credential: credentialBase.extend({
    response: z.object({
      clientDataJSON: canonicalBase64(8192),
      attestationObject: canonicalBase64(48000),
      authenticatorData: canonicalBase64(8192).optional(),
      transports: z.array(z.string().max(30)).max(10).optional(),
      publicKeyAlgorithm: z.number().int().optional(),
      publicKey: canonicalBase64(8192).optional(),
    }),
  }),
});
const assertion = z.object({
  ceremony: token,
  credential: credentialBase.extend({
    response: z.object({
      clientDataJSON: canonicalBase64(8192),
      authenticatorData: canonicalBase64(8192),
      signature: canonicalBase64(8192),
      userHandle: canonicalBase64(128).optional(),
    }),
  }),
});
const revokeSchema = z.object({ credentialId });
function userHandle(userId: string): Buffer {
  return Buffer.from(userId.replaceAll('-', ''), 'hex');
}
/** Reject embedded/cross-origin WebAuthn ceremonies even if the HTTP request
 * comes from a same-origin frame. The library verifies the signed origin/type. */
function topLevelClientData(value: string, origin: string): boolean {
  try {
    const data: unknown = JSON.parse(
      Buffer.from(value, 'base64url').toString('utf8'),
    );
    if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
    const client = data as { crossOrigin?: unknown; topOrigin?: unknown };
    return (
      (client.crossOrigin === undefined || client.crossOrigin === false) &&
      (client.topOrigin === undefined || client.topOrigin === origin)
    );
  } catch {
    return false;
  }
}
function denied(reply: FastifyReply) {
  return reply.code(401).send({
    error:
      'Passkey verification failed. Try again or use another sign-in method.',
  });
}

/** Opt-in web ceremonies. Browser/device credentials remain separate. */
export function registerPasskeyRoutes(
  app: FastifyInstance,
  {
    config,
    auth,
    store,
    limiter,
    tell,
  }: {
    config: AppConfig;
    auth: SessionAuth;
    store: MilestoneStore;
    limiter: RateLimiter;
    tell: Tell;
  },
): void {
  if (!config.PASSKEYS_ENABLED) return;
  const passkeys = store.passkeys;
  if (!passkeys) throw new Error('Passkey storage is unavailable');
  const origin = config.WEB_ORIGIN;
  const rpId = new URL(origin).hostname;
  const emailVerificationRequired = Boolean(
    config.RESEND_API_KEY && config.RESEND_FROM,
  );
  const post = { bodyLimit: MAX_BODY };
  function sameOrigin(request: FastifyRequest, reply: FastifyReply): boolean {
    if (request.headers.origin === origin) return true;
    reply.code(403).send({ error: 'Origin verification failed' });
    return false;
  }
  function budget(
    request: FastifyRequest,
    reply: FastifyReply,
    mode: string,
    userId?: string,
  ): boolean {
    const budgets = [
      { key: `passkey:${mode}:ip:${request.ip}`, limit: 12, windowMs: MINUTE },
      { key: `passkey:${mode}:all`, limit: 120, windowMs: MINUTE },
    ];
    if (userId)
      budgets.push({
        key: `passkey:${mode}:user:${userId}`,
        limit: 10,
        windowMs:
          mode.startsWith('register-') || mode === 'revoke'
            ? 60 * MINUTE
            : MINUTE,
      });
    if (limiter.takeAll(budgets)) return true;
    reply.code(429).send({ error: 'Too many requests' });
    return false;
  }
  async function saveChallenge(binding: CeremonyBinding, challenge: string) {
    const ceremony = generateToken();
    const created = await passkeys!.createCeremony({
      ...binding,
      tokenHash: hashSecret(ceremony),
      challenge,
      rpId,
      origin,
      now: new Date(),
    });
    return created ? ceremony : null;
  }
  function fresh(session: SessionRecord) {
    return Date.now() - session.reauthenticatedAt.getTime() < FRESH_AUTH;
  }
  async function mayEnroll(session: SessionRecord) {
    const user = await store.findUserById(session.userId);
    return Boolean(
      user &&
      (user.passwordHash || user.googleSubject) &&
      (!emailVerificationRequired || user.emailVerifiedAt),
    );
  }
  async function verifyAssertion(
    request: FastifyRequest,
    reply: FastifyReply,
    binding: CeremonyBinding,
  ) {
    const parsed = assertion.safeParse(request.body);
    if (
      !parsed.success ||
      parsed.data.credential.id !== parsed.data.credential.rawId ||
      !topLevelClientData(
        parsed.data.credential.response.clientDataJSON,
        origin,
      )
    ) {
      denied(reply);
      return null;
    }
    const challenge = await passkeys!.consumeCeremony({
      ...binding,
      tokenHash: hashSecret(parsed.data.ceremony),
      origin,
      rpId,
      now: new Date(),
    });
    if (!challenge) {
      denied(reply);
      return null;
    }
    const credential = await passkeys!.findActive(
      parsed.data.credential.id,
      rpId,
    );
    if (
      !credential ||
      (binding.userId !== null && credential.userId !== binding.userId)
    ) {
      denied(reply);
      return null;
    }
    const handle = parsed.data.credential.response.userHandle;
    if (
      (binding.purpose === 'signin' && !handle) ||
      (handle && handle !== userHandle(credential.userId).toString('base64url'))
    ) {
      denied(reply);
      return null;
    }
    const user = await store.findUserById(credential.userId);
    if (!user || (emailVerificationRequired && !user.emailVerifiedAt)) {
      denied(reply);
      return null;
    }
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: parsed.data.credential as AuthenticationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpId,
        requireUserVerification: true,
        credential: {
          id: credential.credentialId,
          publicKey: new Uint8Array(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports,
        },
      });
    } catch {
      denied(reply);
      return null;
    }
    if (
      !verification.verified ||
      !verification.authenticationInfo.userVerified ||
      verification.authenticationInfo.credentialDeviceType !==
        credential.deviceType
    ) {
      denied(reply);
      return null;
    }
    if (
      !(await passkeys!.recordVerifiedAuthentication({
        credentialId: credential.credentialId,
        rpId,
        userId: credential.userId,
        expectedCounter: credential.counter,
        newCounter: verification.authenticationInfo.newCounter,
        backedUp: verification.authenticationInfo.credentialBackedUp,
        now: new Date(),
      }))
    ) {
      denied(reply);
      return null;
    }
    return user;
  }
  app.post('/api/auth/passkeys/options', post, async (request, reply) => {
    if (
      !sameOrigin(request, reply) ||
      !budget(request, reply, 'signin-options')
    )
      return;
    const options = await generateAuthenticationOptions({
      rpID: rpId,
      userVerification: 'required',
      timeout: 60_000,
    });
    const ceremony = await saveChallenge(
      { purpose: 'signin', userId: null, sessionId: null },
      options.challenge,
    );
    if (!ceremony) return denied(reply);
    reply.header('cache-control', 'no-store');
    return { options, ceremony };
  });
  app.post('/api/auth/passkeys/verify', post, async (request, reply) => {
    if (!sameOrigin(request, reply) || !budget(request, reply, 'signin-verify'))
      return;
    const user = await verifyAssertion(request, reply, {
      purpose: 'signin',
      userId: null,
      sessionId: null,
    });
    if (!user) return;
    await store.audit({
      eventType: 'login_succeeded',
      success: true,
      userId: user.id,
      householdId: user.householdId,
      ipAddress: request.ip,
      metadata: { method: 'passkey' },
    });
    await store
      .recordSecurityEvent({
        now: new Date(),
        securityEventType: 'sign_in',
        userId: user.id,
      })
      .catch(() =>
        app.log.warn('failed to record passkey sign-in security event'),
      );
    await auth.issueSession(
      reply,
      user.id,
      true,
      request.headers['user-agent'],
    );
    return { user: { id: user.id, email: user.email } };
  });
  app.get('/api/account/passkeys', async (request, reply) => {
    const session = await auth.authenticate(request, reply);
    if (!session) return;
    const credentials = await passkeys.listActive(session.userId, rpId);
    reply.header('cache-control', 'no-store');
    return {
      passkeys: credentials.map((c) => ({
        id: c.credentialId,
        label: c.label,
        createdAt: c.createdAt.toISOString(),
        lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
        backedUp: c.backedUp,
      })),
    };
  });
  app.post(
    '/api/account/passkeys/register/options',
    post,
    async (request, reply) => {
      if (!sameOrigin(request, reply)) return;
      const session = await auth.authenticateStateChange(request, reply);
      if (
        !session ||
        !budget(request, reply, 'register-options', session.userId)
      )
        return;
      if (!fresh(session) || !(await mayEnroll(session)))
        return reply.code(403).send({
          error:
            'Sign in again with your existing verified method before adding a passkey.',
        });
      const credentials = await passkeys.listActive(session.userId, rpId);
      const options = await generateRegistrationOptions({
        rpName: 'Beacon View',
        rpID: rpId,
        userName: session.email,
        userDisplayName: session.email,
        userID: new Uint8Array(userHandle(session.userId)),
        attestationType: 'none',
        authenticatorSelection: {
          residentKey: 'required',
          userVerification: 'required',
        },
        excludeCredentials: credentials.map((c) => ({
          id: c.credentialId,
          transports: c.transports,
        })),
        timeout: 60_000,
      });
      const ceremony = await saveChallenge(
        { purpose: 'register', userId: session.userId, sessionId: session.id },
        options.challenge,
      );
      if (!ceremony) return denied(reply);
      reply.header('cache-control', 'no-store');
      return { options, ceremony };
    },
  );
  app.post(
    '/api/account/passkeys/register/verify',
    post,
    async (request, reply) => {
      if (!sameOrigin(request, reply)) return;
      const session = await auth.authenticateStateChange(request, reply);
      if (
        !session ||
        !budget(request, reply, 'register-verify', session.userId)
      )
        return;
      if (!fresh(session) || !(await mayEnroll(session)))
        return reply
          .code(403)
          .send({ error: 'Sign in again before adding a passkey.' });
      const parsed = registration.safeParse(request.body);
      if (
        !parsed.success ||
        parsed.data.credential.id !== parsed.data.credential.rawId ||
        !topLevelClientData(
          parsed.data.credential.response.clientDataJSON,
          origin,
        )
      )
        return denied(reply);
      const challenge = await passkeys.consumeCeremony({
        purpose: 'register',
        userId: session.userId,
        sessionId: session.id,
        tokenHash: hashSecret(parsed.data.ceremony),
        origin,
        rpId,
        now: new Date(),
      });
      if (!challenge) return denied(reply);
      let verification;
      try {
        verification = await verifyRegistrationResponse({
          response: parsed.data.credential as RegistrationResponseJSON,
          expectedChallenge: challenge,
          expectedOrigin: origin,
          expectedRPID: rpId,
          requireUserPresence: true,
          requireUserVerification: true,
        });
      } catch {
        return denied(reply);
      }
      if (
        !verification.verified ||
        !verification.registrationInfo?.userVerified
      )
        return denied(reply);
      const info = verification.registrationInfo;
      const outcome = await passkeys.insertVerified({
        credentialId: info.credential.id,
        rpId,
        userId: session.userId,
        sessionId: session.id,
        publicKey: Buffer.from(info.credential.publicKey),
        counter: info.credential.counter,
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
        transports: info.credential.transports ?? [],
        label: parsed.data.label,
        now: new Date(),
      });
      if (outcome !== 'added')
        return reply.code(outcome === 'unauthorized' ? 403 : 409).send({
          error:
            outcome === 'limit'
              ? 'Remove an old passkey before adding another.'
              : 'Unable to add this passkey.',
        });
      await store.audit({
        eventType: 'passkey_added',
        success: true,
        userId: session.userId,
        householdId: session.householdId,
        ipAddress: request.ip,
      });
      await tell({ userId: session.userId }, 'passkey-added', [], request);
      return reply.code(201).send({ added: true });
    },
  );
  app.post(
    '/api/account/passkeys/reauth/options',
    post,
    async (request, reply) => {
      if (!sameOrigin(request, reply)) return;
      const session = await auth.authenticateStateChange(request, reply);
      if (!session || !budget(request, reply, 'reauth-options', session.userId))
        return;
      const credentials = await passkeys.listActive(session.userId, rpId);
      if (!credentials.length) return denied(reply);
      const options = await generateAuthenticationOptions({
        rpID: rpId,
        userVerification: 'required',
        allowCredentials: credentials.map((c) => ({
          id: c.credentialId,
          transports: c.transports,
        })),
        timeout: 60_000,
      });
      const ceremony = await saveChallenge(
        { purpose: 'reauth', userId: session.userId, sessionId: session.id },
        options.challenge,
      );
      if (!ceremony) return denied(reply);
      reply.header('cache-control', 'no-store');
      return { options, ceremony };
    },
  );
  app.post(
    '/api/account/passkeys/reauth/verify',
    post,
    async (request, reply) => {
      if (!sameOrigin(request, reply)) return;
      const session = await auth.authenticateStateChange(request, reply);
      if (!session || !budget(request, reply, 'reauth-verify', session.userId))
        return;
      const user = await verifyAssertion(request, reply, {
        purpose: 'reauth',
        userId: session.userId,
        sessionId: session.id,
      });
      if (!user) return;
      await store.refreshReauthentication(session.id);
      return reply.code(204).send();
    },
  );
  app.post('/api/account/passkeys/revoke', post, async (request, reply) => {
    if (!sameOrigin(request, reply)) return;
    const session = await auth.authenticateStateChange(request, reply);
    if (!session || !budget(request, reply, 'revoke', session.userId)) return;
    if (!fresh(session))
      return reply
        .code(403)
        .send({ error: 'Sign in again before removing a passkey.' });
    const parsed = revokeSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'Invalid passkey.' });
    const user = await store.findUserById(session.userId);
    if (!user || !(user.passwordHash || user.googleSubject))
      return reply
        .code(409)
        .send({ error: 'Keep an existing recovery sign-in method.' });
    if (
      !(await passkeys.revoke({
        credentialId: parsed.data.credentialId,
        rpId,
        userId: session.userId,
        sessionId: session.id,
        now: new Date(),
      }))
    )
      return reply.code(404).send({ error: 'Passkey unavailable.' });
    await store.audit({
      eventType: 'passkey_removed',
      success: true,
      userId: session.userId,
      householdId: session.householdId,
      ipAddress: request.ip,
    });
    await tell({ userId: session.userId }, 'passkey-removed', [], request);
    return reply.code(204).send();
  });
}
