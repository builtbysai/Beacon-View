import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { generateToken, hashSecret } from '../src/security.js';
import { PostgresStore } from '../src/store.js';
import { PostgresReverseClaims } from '../src/postgres-reverse-claims.js';
import { resetTestDatabase, testDatabaseUrl } from './test-database.js';

const url = testDatabaseUrl();
const store = url ? new PostgresStore(url) : null;
describe.skipIf(!store)('pending browser claims', () => {
  beforeEach(async () => resetTestDatabase(store!.pool));
  afterAll(async () => store?.close());
  it('only lets the requesting principal withdraw a request and invalidates its match', async () => {
    const claims = new PostgresReverseClaims(store!.pool);
    const owner = await store!.createAccount(
      'withdraw@example.com',
      'fixture',
      '127.0.0.1',
    );
    const installationId = randomUUID();
    const local = await claims.create(installationId);
    const principal = {
      householdId: owner.householdId,
      requesterId: owner.id,
      id: local.id,
    };
    await claims.request(local.code, {
      ...principal,
      name: 'Synthetic',
      sourceKey: 'browser:default',
    });
    const input = { id: local.id, installationId, proof: local.proof };
    const status = await claims.status(input);
    expect(
      await claims.withdraw({ ...principal, requesterId: randomUUID() }),
    ).toBe(false);
    expect(
      await claims.withdraw({ ...principal, householdId: randomUUID() }),
    ).toBe(false);
    expect(await claims.withdraw(principal)).toBe(true);
    expect(await claims.withdraw(principal)).toBe(false);
    expect(
      await claims.confirm({
        ...input,
        match: status!.match!,
        ipAddress: '127.0.0.1',
      }),
    ).toBeNull();
    expect(await store!.listDevices(owner.householdId)).toHaveLength(0);
  });

  it('requires a new forward grant after removal and never restores a deleted enrollment', async () => {
    const claims = new PostgresReverseClaims(store!.pool);
    const owner = await store!.createAccount(
      'delete@example.com',
      'fixture',
      '127.0.0.1',
    );
    const installationId = randomUUID();
    const pending = await claims.create(installationId);
    await claims.request(pending.code, {
      householdId: owner.householdId,
      requesterId: owner.id,
      name: 'Fixture',
      sourceKey: 'browser:default',
    });
    const local = { installationId, id: pending.id, proof: pending.proof };
    const status = await claims.status(local);
    const approval = {
      ...local,
      match: status!.match!,
      ipAddress: '127.0.0.1',
    };
    const grant = await claims.confirm(approval);
    expect(grant).toBeTruthy();
    expect(
      await store!.deleteDevice(owner.householdId, grant!.deviceId),
    ).toBeTruthy();
    expect(await claims.confirm(approval)).toBeNull();
    const codeHash = hashSecret(generateToken());
    await store!.createPairingCode(
      owner.householdId,
      codeHash,
      new Date(Date.now() + 300000),
      undefined,
      owner.id,
    );
    const forward = await store!.redeemPairingCode({
      codeHash,
      installationId,
      credentialHash: hashSecret(generateToken()),
      name: 'New device',
      now: new Date(),
      ipAddress: '127.0.0.1',
      browserSources: [
        {
          sourceKey: 'browser:synthetic',
          facing: 'external',
          name: 'New device',
        },
      ],
    });
    expect(forward).toBeTruthy();
    const devices = await store!.listDevices(owner.householdId);
    expect(devices).toHaveLength(1);
    expect(devices[0]?.publicDeviceId).not.toBe(grant!.deviceId);
    expect(await claims.confirm(approval)).toBeNull();
  });

  it.each(['cancel', 'replace', 'credential failure'] as const)(
    'keeps enrollment atomic during %s',
    async (action) => {
      const claims = new PostgresReverseClaims(store!.pool);
      const owner = await store!.createAccount(
        'race@example.com',
        'fixture',
        '127.0.0.1',
      );
      const installationId = randomUUID();
      const pending = await claims.create(installationId);
      await claims.request(pending.code, {
        householdId: owner.householdId,
        requesterId: owner.id,
        name: 'Fixture',
        sourceKey: 'browser:default',
      });
      const local = { installationId, id: pending.id, proof: pending.proof };
      const status = await claims.status(local);
      const confirm = () =>
        claims.confirm({
          ...local,
          match: status!.match!,
          ipAddress: '127.0.0.1',
        });
      if (action === 'credential failure') {
        // This constraint exists only in the dedicated synthetic database.
        await store!.pool.query(
          'ALTER TABLE device_credentials ADD CONSTRAINT fixture_decline_insert CHECK (false) NOT VALID',
        );
        try {
          await expect(confirm()).rejects.toMatchObject({
            code: '23514',
            constraint: 'fixture_decline_insert',
          });
          expect(await store!.listDevices(owner.householdId)).toHaveLength(0);
          expect((await claims.status(local))?.state).toBe('requested');
        } finally {
          await store!.pool.query(
            'ALTER TABLE device_credentials DROP CONSTRAINT fixture_decline_insert',
          );
        }
        expect(await confirm()).toBeTruthy();
        return;
      }
      const competing =
        action === 'cancel'
          ? claims.end(local, 'cancel')
          : claims
              .create(installationId, 5, pending)
              .catch((reason: unknown) => {
                if (
                  reason instanceof Error &&
                  reason.message === 'Pairing already pending'
                )
                  return false;
                throw reason;
              });
      const [winner, granted] = await Promise.all([competing, confirm()]);
      expect(Boolean(winner)).toBe(!granted);
      expect(await store!.listDevices(owner.householdId)).toHaveLength(
        granted ? 1 : 0,
      );
      if (winner) expect(await confirm()).toBeNull();
      if (granted) expect((await confirm())?.deviceId).toBe(granted.deviceId);
    },
  );

  it('serializes forward and reverse approval for one installation across households', async () => {
    const claims = new PostgresReverseClaims(store!.pool);
    const owner = await store!.createAccount(
      'owner@example.com',
      'fixture',
      '127.0.0.1',
    );
    const other = await store!.createAccount(
      'other@example.com',
      'fixture',
      '127.0.0.2',
    );
    const installationId = randomUUID();
    const pending = await claims.create(installationId);
    const principal = { householdId: owner.householdId, requesterId: owner.id };
    await claims.request(pending.code, {
      ...principal,
      name: 'Desk',
      sourceKey: 'browser:default',
    });
    const proof = { installationId, id: pending.id, proof: pending.proof };
    const status = await claims.status(proof);
    const codeHash = hashSecret(generateToken());
    await store!.createPairingCode(
      other.householdId,
      codeHash,
      new Date(Date.now() + 300000),
      undefined,
      other.id,
    );
    const [forward, reverse] = await Promise.all([
      store!.redeemPairingCode({
        codeHash,
        installationId: installationId.toUpperCase(),
        credentialHash: hashSecret(generateToken()),
        name: 'Forward',
        now: new Date(),
        ipAddress: '127.0.0.1',
        browserSources: [
          {
            sourceKey: 'browser:synthetic',
            facing: 'external',
            name: 'Forward',
          },
        ],
      }),
      claims.confirm({
        ...proof,
        match: status!.match!,
        ipAddress: '127.0.0.1',
      }),
    ]);
    const devices = await Promise.all([
      store!.listDevices(other.householdId),
      store!.listDevices(owner.householdId),
    ]);
    expect(devices.flat()).toHaveLength(1);
    expect(devices[1]).toHaveLength(reverse ? 1 : 0);
    expect(typeof forward === 'object' && forward !== null).toBe(!reverse);
  });

  it.each(['rotation', 'revocation'])(
    'refuses lost-response recovery after %s',
    async (change) => {
      const claims = new PostgresReverseClaims(store!.pool);
      const owner = await store!.createAccount(
        'owner@example.com',
        'fixture',
        '127.0.0.1',
      );
      const installationId = randomUUID();
      const pending = await claims.create(installationId);
      const principal = {
        householdId: owner.householdId,
        requesterId: owner.id,
      };
      await claims.request(pending.code, {
        ...principal,
        name: 'Desk',
        sourceKey: 'browser:default',
      });
      const proof = { installationId, id: pending.id, proof: pending.proof };
      const status = await claims.status(proof);
      const input = { ...proof, match: status!.match!, ipAddress: '127.0.0.1' };
      const grant = await claims.confirm(input);
      expect(grant).toBeTruthy();
      if (change === 'rotation') {
        const rotated = await store!.rotateDeviceCredential({
          currentHash: hashSecret(grant!.credential),
          newHash: hashSecret(generateToken()),
          maxAgeMs: 60000,
          now: new Date(Date.now() + 120000),
        });
        expect(rotated?.publicDeviceId).toBe(grant!.deviceId);
      } else {
        expect(
          await store!.revokeDevice(owner.householdId, grant!.deviceId),
        ).toBeTruthy();
      }
      expect(await claims.confirm(input)).toBeNull();
      expect(await store!.listDevices(owner.householdId)).toHaveLength(1);
    },
  );

  it('returns the same grant on a lost reply and denies a copied code', async () => {
    const claims = new PostgresReverseClaims(store!.pool);
    const owner = await store!.createAccount(
      'owner@example.com',
      'fixture',
      '127.0.0.1',
    );
    const installationId = randomUUID();
    const pending = await claims.create(installationId);
    const binding = { householdId: owner.householdId, requesterId: owner.id };
    expect(
      await claims.request(pending.code, {
        ...binding,
        name: 'Desk',
        sourceKey: 'browser:fixture',
      }),
    ).toBe(pending.id);
    const input = {
      ...binding,
      installationId,
      id: pending.id,
      proof: pending.proof,
      ipAddress: '127.0.0.1',
    };
    expect(await claims.approve({ ...input, proof: pending.code })).toBeNull();
    const local = await claims.status(input);
    expect(local?.match).toMatch(/^[A-F0-9]{8}$/);
    expect(local).toEqual(await claims.status({ id: pending.id, ...binding }));
    expect(Object.keys(local!).sort()).toEqual([
      'expiresAt',
      'household',
      'match',
      'name',
      'state',
    ]);
    expect(await claims.status({ ...input, proof: pending.code })).toBeNull();
    expect(
      await claims.status({
        ...binding,
        id: pending.id,
        requesterId: randomUUID(),
      }),
    ).toBeNull();
    expect(
      await claims.status({
        ...binding,
        id: pending.id,
        householdId: randomUUID(),
      }),
    ).toBeNull();
    await store!.pool.query(
      "UPDATE household_members SET expires_at=clock_timestamp()-interval '1 second' WHERE household_id=$1 AND user_id=$2",
      [owner.householdId, owner.id],
    );
    expect(await claims.status(input)).toBeNull();
    expect(await claims.status({ id: pending.id, ...binding })).toBeNull();
    expect(await claims.approve(input)).toBeNull();
    await store!.pool.query(
      'UPDATE household_members SET expires_at=NULL WHERE household_id=$1 AND user_id=$2',
      [owner.householdId, owner.id],
    );
    const winners = (
      await Promise.all([claims.approve(input), claims.approve(input)])
    ).filter(Boolean);
    expect(winners).toHaveLength(2);
    expect(winners[0]?.deviceId === winners[1]?.deviceId).toBe(true);
    expect(winners[0]?.credential === winners[1]?.credential).toBe(true);
    expect(await claims.approve({ ...input, proof: pending.code })).toBeNull();
    const audit = await store!.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM audit_events WHERE event_type='device_paired' AND household_id=$1",
      [owner.householdId],
    );
    expect(audit.rows[0]?.n).toBe(1);
    await store!.pool.query(
      "UPDATE reverse_claims SET created_at=created_at-interval '20 minutes',expires_at=expires_at-interval '20 minutes' WHERE id=$1",
      [input.id],
    );
    expect(await claims.approve(input)).toBeNull();
    expect(await store!.listDevices(owner.householdId)).toHaveLength(1);
    expect(await claims.end(input, 'cancel')).toBe(false);
    await claims.create(randomUUID());
    expect(
      (
        await store!.pool.query('SELECT 1 FROM reverse_claims WHERE id=$1', [
          input.id,
        ])
      ).rowCount,
    ).toBe(0);
    expect(await store!.listDevices(owner.householdId)).toHaveLength(1);
    await expect(claims.create(installationId)).rejects.toThrow(
      'Pairing already pending',
    );
  });

  it('serializes competing households and requires the original tab to reject', async () => {
    const claims = new PostgresReverseClaims(store!.pool);
    const installationId = randomUUID();
    const pending = await claims.create(installationId);
    const owners = await Promise.all(
      ['a', 'b'].map((name) =>
        store!.createAccount(name + '@example.com', 'fixture', '127.0.0.1'),
      ),
    );
    const request = (index: number) =>
      claims.request(pending.code, {
        householdId: owners[index]!.householdId,
        requesterId: owners[index]!.id,
        sourceKey: 'browser:fixture',
        name: 'Synthetic',
      });
    expect(
      (await Promise.all([request(0), request(1)])).map(Boolean).sort(),
    ).toEqual([false, true]);
    const bound = { ...pending, installationId };
    expect(await claims.end({ ...bound, proof: pending.code }, 'reject')).toBe(
      false,
    );
    expect(
      await claims.end({ ...bound, installationId: randomUUID() }, 'cancel'),
    ).toBe(false);
    expect(await claims.end(bound, 'reject')).toBe(true);
    expect(await request(0)).toBe(false);
  });
  it('invalidates replaced codes and only accepts one cancellation', async () => {
    const claims = new PostgresReverseClaims(store!.pool);
    const installationId = randomUUID();
    const first = await claims.create(installationId);
    await expect(claims.create(installationId)).rejects.toThrow(
      'Pairing already pending',
    );
    await expect(
      claims.create(installationId, 15, { id: first.id, proof: randomUUID() }),
    ).rejects.toThrow('Pairing already pending');
    const second = await claims.create(installationId, 15, first);
    expect(await claims.end({ ...first, installationId }, 'cancel')).toBe(
      false,
    );
    const cancel = () => claims.end({ ...second, installationId }, 'cancel');
    expect((await Promise.all([cancel(), cancel()])).sort()).toEqual([
      false,
      true,
    ]);
  });
});
