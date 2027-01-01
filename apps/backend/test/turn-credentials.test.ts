import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { RateLimiter } from '../src/rate-limit.js';
import {
  createTurnCredential,
  reserveTurnPair,
} from '../src/turn-credentials.js';

describe('ephemeral TURN credentials', () => {
  it('creates a deterministic Coturn REST credential with a ten-minute expiry', () => {
    const secret = 'test-shared-secret-with-at-least-32-bytes';
    const credential = createTurnCredential(
      secret,
      600,
      new Date('2026-07-24T12:00:00.000Z'),
      'test-nonce',
    );

    expect(credential.username).toBe('1784895000:test-nonce');
    expect(credential.expiresAt.toISOString()).toBe('2026-07-24T12:10:00.000Z');
    expect(credential.credential).toBe(
      createHmac('sha1', secret).update(credential.username).digest('base64'),
    );
    expect(JSON.stringify(credential)).not.toContain(secret);
  });

  it('does not let an exhausted principal consume shared camera budgets', () => {
    const limiter = new RateLimiter();
    const now = Date.now();
    const first = {
      cameraId: 'one',
      householdId: 'home',
      principal: 'user:first',
      guest: false,
      source: 'local',
    };
    try {
      for (let index = 0; index < 24; index += 1)
        expect(reserveTurnPair(limiter, first, now)).toBe(true);
      for (let index = 0; index < 100; index += 1)
        expect(
          reserveTurnPair(
            limiter,
            { ...first, source: 'other', cameraId: 'two' },
            now,
          ),
        ).toBe(false);
      const second = { ...first, principal: 'user:second' };
      for (let index = 0; index < 8; index += 1)
        expect(reserveTurnPair(limiter, second, now)).toBe(true);
      expect(reserveTurnPair(limiter, second, now)).toBe(false);
      expect(reserveTurnPair(limiter, first, now + 60_001)).toBe(true);
    } finally {
      limiter.close();
    }
  });

  it('bounds repeated guest renewal across minute windows without limiting another link', () => {
    const limiter = new RateLimiter();
    const start = Date.now();
    const guest = {
      cameraId: 'camera',
      householdId: 'household',
      principal: 'guest:first',
      guest: true,
      source: 'local',
    };
    try {
      for (let window = 0; window < 5; window += 1)
        for (let index = 0; index < 12; index += 1)
          expect(reserveTurnPair(limiter, guest, start + window * 60_001)).toBe(
            true,
          );
      expect(reserveTurnPair(limiter, guest, start + 5 * 60_001)).toBe(false);
      expect(
        reserveTurnPair(
          limiter,
          { ...guest, principal: 'guest:second' },
          start + 5 * 60_001,
        ),
      ).toBe(true);
      expect(reserveTurnPair(limiter, guest, start + 10 * 60_001)).toBe(true);
    } finally {
      limiter.close();
    }
  });
});
