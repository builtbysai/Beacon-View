import { randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { type CeremonyBinding } from '../src/postgres-passkey-repository.js';
import { generateToken, hashSecret } from '../src/security.js';
import { PostgresStore } from '../src/store.js';
import { resetTestDatabase, testDatabaseUrl } from './test-database.js';

const url = testDatabaseUrl();
const store = url ? new PostgresStore(url) : null;
const repo = store?.passkeys ?? null;
const origin = 'https://beacon.example.test';
const rpId = 'beacon.example.test';
const now = new Date();

async function account(email: string, reauthenticatedAt = now) {
  const user = await store!.createAccount(
    email,
    'unused-fixture-hash',
    '127.0.0.1',
  );
  const tokenHash = hashSecret(generateToken());
  await store!.createSession({
    userId: user.id,
    tokenHash,
    csrfHash: hashSecret(generateToken()),
    idleExpiresAt: new Date(now.getTime() + 3_600_000),
    absoluteExpiresAt: new Date(now.getTime() + 7_200_000),
    reauthenticatedAt,
  });
  const session = await store!.findSession(tokenHash, now);
  if (!session) throw new Error('fixture session missing');
  return { userId: user.id, sessionId: session.id };
}
function ceremony<T extends CeremonyBinding>(binding: T) {
  return {
    ...binding,
    origin,
    rpId,
    now,
    tokenHash: hashSecret(generateToken()),
    challenge: generateToken(),
  };
}
const credential = (
  binding: { userId: string; sessionId: string },
  id = generateToken(),
  counter = 0,
) => ({
  ...binding,
  credentialId: id,
  rpId,
  publicKey: randomBytes(32),
  counter,
  deviceType: 'multiDevice' as const,
  backedUp: true,
  transports: ['internal'],
  label: 'Fixture passkey',
  now,
});

describe.skipIf(!repo)('passkey persistence and single-use ceremonies', () => {
  beforeEach(async () => resetTestDatabase(store!.pool));
  afterAll(async () => store?.close());
  it('allows exactly one anonymous ceremony consumption and rejects wrong scope without consuming it', async () => {
    const c = ceremony({ purpose: 'signin', userId: null, sessionId: null });
    expect(await repo!.createCeremony(c)).toBe(true);
    expect(
      await repo!.consumeCeremony({
        ...c,
        origin: 'https://other.example.test',
      }),
    ).toBeNull();
    const results = await Promise.all([
      repo!.consumeCeremony(c),
      repo!.consumeCeremony(c),
    ]);
    expect(results.filter((v) => v === c.challenge)).toHaveLength(1);
    expect(results.filter((v) => v === null)).toHaveLength(1);
  });
  it('binds enrollment to the exact active, recently authenticated account and session', async () => {
    const a = await account('a@example.test');
    const b = await account('b@example.test');
    const stale = await account(
      'stale@example.test',
      new Date(now.getTime() - 11 * 60_000),
    );
    const c = ceremony({ purpose: 'register', ...a });
    expect(await repo!.createCeremony({ ...c, ...b, userId: a.userId })).toBe(
      false,
    );
    expect(
      await repo!.createCeremony(ceremony({ purpose: 'register', ...stale })),
    ).toBe(false);
    expect(await repo!.createCeremony(c)).toBe(true);
    expect(await repo!.consumeCeremony({ ...c, ...b })).toBeNull();
    expect(await repo!.consumeCeremony({ ...c, purpose: 'reauth' })).toBeNull();
    await store!.revokeSession(a.sessionId);
    expect(await repo!.consumeCeremony(c)).toBeNull();
    expect(await repo!.insertVerified(credential(a))).toBe('unauthorized');
  });
  it('never returns expired ceremony challenges and prunes the expired records', async () => {
    const c = ceremony({ purpose: 'signin', userId: null, sessionId: null });
    expect(await repo!.createCeremony(c)).toBe(true);
    const after = new Date(now.getTime() + 5 * 60_000);
    expect(await repo!.consumeCeremony({ ...c, now: after })).toBeNull();
    expect(
      (await store!.purgeExpiredCredentials(after)).passkeyCeremonies,
    ).toBe(1);
  });
  it('rejects duplicate credential IDs across accounts, isolates listing and bounds active enrollment', async () => {
    const a = await account('a@example.test');
    const b = await account('b@example.test');
    const c = credential(a);
    expect(await repo!.insertVerified(c)).toBe('added');
    expect(await repo!.insertVerified(credential(b, c.credentialId))).toBe(
      'duplicate',
    );
    expect(await repo!.listActive(b.userId, rpId)).toHaveLength(0);
    expect((await repo!.findActive(c.credentialId, rpId))?.publicKey).toEqual(
      c.publicKey,
    );
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, () => repo!.insertVerified(credential(a))),
    );
    expect(outcomes.filter((v) => v === 'added')).toHaveLength(9);
    expect(outcomes.filter((v) => v === 'limit')).toHaveLength(1);
  });
  it('atomically checks counters and revocation without trusting the claimant account', async () => {
    const a = await account('a@example.test');
    const b = await account('b@example.test');
    const c = credential(a, generateToken(), 1);
    expect(await repo!.insertVerified(c)).toBe('added');
    const update = {
      credentialId: c.credentialId,
      rpId,
      userId: a.userId,
      expectedCounter: 1,
      newCounter: 2,
      backedUp: true,
      now,
    };
    expect(
      await repo!.recordVerifiedAuthentication({ ...update, userId: b.userId }),
    ).toBe(false);
    expect(
      await repo!.recordVerifiedAuthentication({ ...update, newCounter: 1 }),
    ).toBe(false);
    expect(
      (
        await Promise.all([
          repo!.recordVerifiedAuthentication(update),
          repo!.recordVerifiedAuthentication(update),
        ])
      ).filter(Boolean),
    ).toHaveLength(1);
    expect(
      await repo!.revoke({ ...b, credentialId: c.credentialId, rpId, now }),
    ).toBe(false);
    expect(
      await repo!.revoke({ ...a, credentialId: c.credentialId, rpId, now }),
    ).toBe(true);
    expect(await repo!.findActive(c.credentialId, rpId)).toBeNull();
    expect(
      await repo!.recordVerifiedAuthentication({
        ...update,
        expectedCounter: 2,
        newCounter: 3,
      }),
    ).toBe(false);
  });
  it('isolates credentials from a different relying party even in the same database', async () => {
    const a = await account('rp@example.test');
    const c = credential(a);
    const otherRp = 'stage.example.test';
    expect(await repo!.insertVerified(c)).toBe('added');
    expect(await repo!.hasActive(a.userId, otherRp)).toBe(false);
    expect(await repo!.listActive(a.userId, otherRp)).toHaveLength(0);
    expect(await repo!.findActive(c.credentialId, otherRp)).toBeNull();
    expect(
      await repo!.recordVerifiedAuthentication({
        credentialId: c.credentialId,
        rpId: otherRp,
        userId: a.userId,
        expectedCounter: 0,
        newCounter: 0,
        backedUp: true,
        now,
      }),
    ).toBe(false);
    expect(
      await repo!.revoke({
        ...a,
        credentialId: c.credentialId,
        rpId: otherRp,
        now,
      }),
    ).toBe(false);
    expect(await repo!.hasActive(a.userId, rpId)).toBe(true);
  });
  it('accepts zero-counter synced credentials with independently verified assertions', async () => {
    const a = await account('sync@example.test');
    const c = credential(a);
    expect(await repo!.insertVerified(c)).toBe('added');
    expect(
      await repo!.recordVerifiedAuthentication({
        credentialId: c.credentialId,
        rpId,
        userId: a.userId,
        expectedCounter: 0,
        newCounter: 0,
        backedUp: true,
        now,
      }),
    ).toBe(true);
  });
});
