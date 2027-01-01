import { createHmac, randomUUID } from 'node:crypto';

import type { RateLimiter } from './rate-limit.js';

interface TurnCredential {
  credential: string;
  expiresAt: Date;
  username: string;
}

export function createTurnCredential(
  sharedSecret: string,
  lifetimeSeconds: number,
  now = new Date(),
  nonce: string = randomUUID(),
): TurnCredential {
  const expiresAt = new Date(now.getTime() + lifetimeSeconds * 1_000);
  const username = `${Math.floor(expiresAt.getTime() / 1_000)}:${nonce}`;
  const credential = createHmac('sha1', sharedSecret)
    .update(username)
    .digest('base64');
  return { credential, expiresAt, username };
}

/** A reservation covers one fresh viewer/device credential pair. The
 * limits supplement, rather than replace, coturn's allocation quotas. */
export function reserveTurnPair(
  limiter: RateLimiter,
  input: {
    cameraId: string;
    householdId: string;
    principal: string;
    guest: boolean;
    source: string;
  },
  now = Date.now(),
): boolean {
  const minute = 60_000;
  return limiter.takeAll(
    [
      {
        key: `turn-principal:${input.principal}`,
        limit: input.guest ? 12 : 24,
        windowMs: minute,
      },
      {
        key: `turn-principal-sustained:${input.principal}`,
        limit: input.guest ? 60 : 120,
        windowMs: 10 * minute,
      },
      { key: `turn-camera:${input.cameraId}`, limit: 32, windowMs: minute },
      {
        key: `turn-household:${input.householdId}`,
        limit: 64,
        windowMs: minute,
      },
      { key: `turn-source:${input.source}`, limit: 80, windowMs: minute },
      { key: 'turn-global', limit: 120, windowMs: minute },
    ],
    now,
  );
}
