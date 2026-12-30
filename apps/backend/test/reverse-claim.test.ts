import { describe, it, expect } from 'vitest';
import { pendingClaim, transitionClaim } from '../src/reverse-claim.js';

describe('browser reverse claim decisions', () => {
  const binding = {
    householdId: 'home',
    requesterId: 'owner',
    sourceKey: 'browser:fixture',
    name: 'Desk',
  };
  const request = { type: 'request', authorized: true, binding } as const;
  const finish = {
    type: 'claim',
    proofVerified: true,
    reauthorized: true,
    deviceId: 'fixture',
  } as const;
  const pending = pendingClaim(0);
  const requested = transitionClaim(pending, 1, request)!;

  it('uses a fixed server deadline including the exact boundary', () => {
    expect(pending.expiresAt).toBe(300000);
    for (const minutes of [5, 10, 15] as const) {
      const claim = pendingClaim(100, minutes);
      expect(claim.expiresAt).toBe(100 + minutes * 60000);
      expect(transitionClaim(claim, claim.expiresAt, request)?.state).toBe(
        'expired',
      );
    }
    expect(() => pendingClaim(0, 20 as 5)).toThrow(RangeError);
    expect(transitionClaim(requested, NaN, finish)).toBeNull();
    expect(transitionClaim(requested, 300000, finish)?.state).toBe('expired');
  });

  it('locks the requester and requires fresh authority plus local proof', () => {
    expect(transitionClaim(pending, 1, finish)).toBeNull();
    expect(
      transitionClaim(pending, 1, { ...request, authorized: false }),
    ).toBeNull();
    expect(
      transitionClaim(requested, 2, {
        ...request,
        binding: { ...binding, householdId: 'other' },
      }),
    ).toBeNull();
    expect(
      transitionClaim(requested, 2, { ...finish, reauthorized: false }),
    ).toBeNull();
    for (const type of ['claim', 'cancel', 'reject'] as const)
      expect(
        transitionClaim(requested, 2, {
          ...finish,
          type,
          proofVerified: false,
        }),
      ).toBeNull();
    expect(transitionClaim(requested, 299999, finish)).toEqual({
      state: 'claimed',
      deviceId: 'fixture',
      expiresAt: 300000,
    });
  });

  it('prevents replay after cancellation, rejection, expiry or consumption', () => {
    for (const terminal of [
      transitionClaim(pending, 1, { type: 'cancel', proofVerified: true }),
      transitionClaim(requested, 2, { type: 'cancel', proofVerified: true }),
      transitionClaim(requested, 2, { type: 'reject', proofVerified: true }),
      transitionClaim(requested, 300000, finish),
      transitionClaim(requested, 2, finish),
    ]) {
      expect(transitionClaim(terminal!, 3, finish)).toBeNull();
      expect(transitionClaim(terminal!, 3, request)).toBeNull();
    }
  });
});
