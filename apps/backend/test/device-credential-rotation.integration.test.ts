import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { generateToken, hashSecret } from '../src/security.js';
import Fastify from 'fastify';
import { RateLimiter } from '../src/rate-limit.js';
import { registerDeviceRuntimeRoutes } from '../src/device-runtime-routes.js';
import type { HouseholdEventHub } from '../src/household-events.js';
import type { SessionAuth } from '../src/session-auth.js';
import type { SignalingHub } from '../src/signaling.js';
import { PostgresStore } from '../src/store.js';
import { resetTestDatabase, testDatabaseUrl } from './test-database.js';

const databaseUrl = testDatabaseUrl();
const store = databaseUrl
  ? new PostgresStore(databaseUrl, {
      encryptionKey: randomBytes(32).toString('base64url'),
      fingerprintKey: randomBytes(32).toString('base64url'),
    })
  : null;

const MONTH_MS = 30 * 24 * 60 * 60 * 1_000;

async function pairedCamera() {
  const owner = await store!.createAccount(
    'rotation@example.com',
    'irrelevant-test-hash',
    '127.0.0.1',
  );
  const now = new Date();
  await store!.createPairingCode(
    owner.householdId,
    hashSecret('ROTATE1234'),
    new Date(now.getTime() + 60_000),
  );
  const device = await store!.redeemPairingCode({
    codeHash: hashSecret('ROTATE1234'),
    credentialHash: hashSecret('first-credential'),
    installationId: randomUUID(),
    ipAddress: '127.0.0.1',
    name: 'Rotation camera',
    now,
  });
  if (!device || typeof device === 'string') throw new Error('Expected device');
  return { device, now };
}

async function ageCredential(days: number) {
  await store!.pool.query(
    `UPDATE device_credentials
     SET created_at = created_at - ($1 * interval '1 day'),
         rotated_at = rotated_at - ($1 * interval '1 day')`,
    [days],
  );
}

const TTL_MS = 15 * 60_000;
async function prepare(currentHash: string, candidateHash: string, now: Date) {
  return store!.prepareDeviceCredentialRotation({
    currentHash,
    candidateHash,
    now,
    maxAgeMs: MONTH_MS,
    pendingTtlMs: TTL_MS,
  });
}

describe.skipIf(!store)('device credential rotation (V22)', () => {
  beforeEach(async () => resetTestDatabase(store!.pool));
  afterAll(async () => store?.close());

  it('rotates only an old credential, keeps the old one until the new one is used, and then retires it', async () => {
    const { now } = await pairedCamera();
    const first = hashSecret('first-credential');
    const second = hashSecret('second-credential');

    expect(
      await store!.rotateDeviceCredential({
        currentHash: first,
        maxAgeMs: MONTH_MS,
        newHash: second,
        now,
      }),
    ).toBeNull();

    await ageCredential(31);
    expect(
      await store!.rotateDeviceCredential({
        currentHash: first,
        maxAgeMs: MONTH_MS,
        newHash: second,
        now,
      }),
    ).not.toBeNull();

    // The reply may never have arrived: both credentials work.
    expect(await store!.findDeviceByCredential(first)).not.toBeNull();
    expect(await store!.findDeviceByCredential(second)).not.toBeNull();
    // Using the new one retires the old one for good.
    expect(await store!.findDeviceByCredential(first)).toBeNull();
    expect(await store!.findDeviceByCredential(second)).not.toBeNull();

    const row = await store!.pool.query<{
      lastUsedAt: Date | null;
      previous: string | null;
    }>(
      `SELECT last_used_at AS "lastUsedAt", previous_credential_hash AS previous
       FROM device_credentials`,
    );
    expect(row.rows[0]?.previous).toBeNull();
    expect(row.rows[0]?.lastUsedAt).not.toBeNull();
  });

  it('can rotate again from the old credential when the first reply was lost', async () => {
    const { now } = await pairedCamera();
    const first = hashSecret('first-credential');
    await ageCredential(31);
    await store!.rotateDeviceCredential({
      currentHash: first,
      maxAgeMs: 0,
      newHash: hashSecret('lost-reply'),
      now,
    });
    // The camera still holds the old credential and asks again.
    expect(
      await store!.rotateDeviceCredential({
        currentHash: first,
        maxAgeMs: 0,
        newHash: hashSecret('second-try'),
        now,
      }),
    ).not.toBeNull();
    expect(
      await store!.findDeviceByCredential(hashSecret('lost-reply')),
    ).toBeNull();
    expect(
      await store!.findDeviceByCredential(hashSecret('second-try')),
    ).not.toBeNull();
  });

  it('does not rotate a revoked or unknown credential', async () => {
    const { now } = await pairedCamera();
    expect(
      await store!.rotateDeviceCredential({
        currentHash: hashSecret('never-issued'),
        maxAgeMs: 0,
        newHash: hashSecret('x'),
        now,
      }),
    ).toBeNull();
    await store!.pool.query('UPDATE device_credentials SET revoked_at = now()');
    expect(
      await store!.rotateDeviceCredential({
        currentHash: hashSecret('first-credential'),
        maxAgeMs: 0,
        newHash: hashSecret('y'),
        now,
      }),
    ).toBeNull();
  });

  it('prepares without authorizing the candidate, commits atomically, and acknowledges a lost commit response', async () => {
    const { now, device } = await pairedCamera();
    const old = hashSecret('first-credential');
    const candidate = hashSecret(generateToken());
    expect(await prepare(old, candidate, now)).toBe('not-due');
    await ageCredential(31);
    expect(await prepare(old, candidate, now)).toBe('prepared');
    expect(await prepare(old, candidate, now)).toBe('prepared');
    expect(await store!.findDeviceByCredential(old)).not.toBeNull();
    expect(await store!.findDeviceByCredential(candidate)).toBeNull();
    expect(await store!.heartbeat(candidate, now)).toBeNull();
    expect(
      await store!.findCameraForDeviceCredential(
        candidate,
        device.publicCameraId,
      ),
    ).toBeNull();
    expect(
      await store!.syncDeviceCameras(
        candidate,
        [{ sourceKey: 'rear', name: 'Rear', facing: 'rear' }],
        now,
      ),
    ).toBeNull();
    // Competing preparations are confined to the original current bearer.
    expect(await prepare(old, hashSecret(generateToken()), now)).toBe(
      'conflict',
    );
    expect(await prepare(candidate, hashSecret(generateToken()), now)).toBe(
      'unauthorized',
    );
    const confirmations = await Promise.all([
      store!.commitDeviceCredentialRotation({ candidateHash: candidate, now }),
      store!.commitDeviceCredentialRotation({ candidateHash: candidate, now }),
    ]);
    expect(confirmations).toEqual([true, true]);
    expect(
      await store!.commitDeviceCredentialRotation({
        candidateHash: candidate,
        now,
      }),
    ).toBe(true);
    expect(await store!.findDeviceByCredential(old)).toBeNull();
    expect(await store!.findDeviceByCredential(candidate)).not.toBeNull();
    expect(await store!.heartbeat(old, now)).toBeNull();
    expect(
      await store!.syncDeviceCameras(
        old,
        [{ sourceKey: 'rear', name: 'Rear', facing: 'rear' }],
        now,
      ),
    ).toBeNull();
    expect(await store!.heartbeat(candidate, now)).not.toBeNull();
    expect(
      await store!.findCameraForDeviceCredential(old, device.publicCameraId),
    ).toBeNull();
    // A v2 credential cannot silently return to the legacy previous-bearer mechanism.
    await ageCredential(31);
    expect(
      await store!.rotateDeviceCredential({
        currentHash: candidate,
        newHash: hashSecret(generateToken()),
        now,
        maxAgeMs: 0,
      }),
    ).toBeNull();
    const row = await store!.pool.query(
      'SELECT previous_credential_hash, pending_credential_hash, pending_credential_expires_at, rotation_v2 FROM device_credentials',
    );
    expect(row.rows).toEqual([
      {
        previous_credential_hash: null,
        pending_credential_hash: null,
        pending_credential_expires_at: null,
        rotation_v2: true,
      },
    ]);
    const events = await store!.pool.query<{ metadata: { protocol: number } }>(
      "SELECT metadata FROM audit_events WHERE event_type='device_credential_rotated'",
    );
    expect(events.rowCount).toBe(1);
    expect(events.rows[0]?.metadata).toMatchObject({ protocol: 2 });
    expect(JSON.stringify(events.rows)).not.toContain(candidate);
  });

  it('serializes concurrent preparations and permits retry after expiration without invalidating the original bearer', async () => {
    const { now } = await pairedCamera();
    await ageCredential(31);
    const old = hashSecret('first-credential'),
      a = hashSecret(generateToken()),
      b = hashSecret(generateToken());
    const results = await Promise.all([
      prepare(old, a, now),
      prepare(old, b, now),
    ]);
    expect(results.sort()).toEqual(['conflict', 'prepared']);
    const later = new Date(now.getTime() + TTL_MS + 1);
    expect(
      await store!.commitDeviceCredentialRotation({
        candidateHash: a,
        now: later,
      }),
    ).toBe(false);
    expect(
      await store!.commitDeviceCredentialRotation({
        candidateHash: b,
        now: later,
      }),
    ).toBe(false);
    expect(await store!.findDeviceByCredential(old)).not.toBeNull();
    expect(await prepare(old, b, later)).toBe('prepared');
    expect(
      await store!.commitDeviceCredentialRotation({
        candidateHash: b,
        now: later,
      }),
    ).toBe(true);
    expect(await store!.findDeviceByCredential(old)).toBeNull();
  });

  it('does not commit or prepare after revocation, nor allow a current token to be its own candidate', async () => {
    const { now } = await pairedCamera();
    await ageCredential(31);
    const old = hashSecret('first-credential'),
      candidate = hashSecret(generateToken());
    expect(await prepare(old, old, now)).toBe('conflict');
    expect(await prepare(old, candidate, now)).toBe('prepared');
    // Explicit legacy rotation cannot replace a live pending v2 proposal.
    expect(
      await store!.rotateDeviceCredential({
        currentHash: old,
        newHash: hashSecret(generateToken()),
        now,
        maxAgeMs: 0,
      }),
    ).toBeNull();
    await store!.pool.query('UPDATE device_credentials SET revoked_at=now()');
    expect(
      await store!.commitDeviceCredentialRotation({
        candidateHash: candidate,
        now,
      }),
    ).toBe(false);
    expect(await prepare(old, candidate, now)).toBe('unauthorized');
  });

  it('rejects a candidate already associated with another household', async () => {
    const { now } = await pairedCamera();
    const other = await store!.createAccount(
      'other-rotation@example.com',
      'irrelevant-test-hash',
      '127.0.0.1',
    );
    const otherRaw = generateToken();
    const code = hashSecret('OTHERROTATE');
    await store!.createPairingCode(
      other.householdId,
      code,
      new Date(now.getTime() + 60_000),
    );
    const otherDevice = await store!.redeemPairingCode({
      codeHash: code,
      credentialHash: hashSecret(otherRaw),
      installationId: randomUUID(),
      ipAddress: '127.0.0.1',
      name: 'Other synthetic camera',
      now,
    });
    expect(typeof otherDevice).toBe('object');
    await ageCredential(31);
    const old = hashSecret('first-credential');
    expect(await prepare(old, hashSecret(otherRaw), now)).toBe('conflict');
    expect(
      await store!.commitDeviceCredentialRotation({
        candidateHash: hashSecret(otherRaw),
        now,
      }),
    ).toBe(false);
    expect(await store!.findDeviceByCredential(old)).not.toBeNull();
    expect(
      (await store!.findDeviceByCredential(hashSecret(otherRaw)))?.householdId,
    ).toBe(other.householdId);
  });

  it('clears a legacy predecessor when an upgraded device commits v2', async () => {
    const { now } = await pairedCamera();
    const first = hashSecret('first-credential'),
      legacy = hashSecret(generateToken()),
      candidate = hashSecret(generateToken());
    await ageCredential(31);
    expect(
      await store!.rotateDeviceCredential({
        currentHash: first,
        newHash: legacy,
        maxAgeMs: MONTH_MS,
        now,
      }),
    ).not.toBeNull();
    await ageCredential(31);
    expect(await prepare(legacy, candidate, now)).toBe('prepared');
    expect(
      await store!.commitDeviceCredentialRotation({
        candidateHash: candidate,
        now,
      }),
    ).toBe(true);
    expect(await store!.findDeviceByCredential(first)).toBeNull();
    expect(await store!.findDeviceByCredential(legacy)).toBeNull();
    expect(await store!.findDeviceByCredential(candidate)).not.toBeNull();
  });

  it('cannot keep a candidate authenticated after owner revocation racing with commit', async () => {
    const { now, device } = await pairedCamera();
    const old = hashSecret('first-credential'),
      candidate = hashSecret(generateToken());
    const identity = await store!.findDeviceByCredential(old);
    await ageCredential(31);
    expect(await prepare(old, candidate, now)).toBe('prepared');
    const [, revoked] = await Promise.all([
      store!.commitDeviceCredentialRotation({ candidateHash: candidate, now }),
      store!.revokeDevice(identity!.householdId, device.publicDeviceId),
    ]);
    expect(revoked).not.toBeNull();
    expect(await store!.findDeviceByCredential(old)).toBeNull();
    expect(await store!.findDeviceByCredential(candidate)).toBeNull();
    expect(
      await store!.commitDeviceCredentialRotation({
        candidateHash: candidate,
        now,
      }),
    ).toBe(false);
  });

  it('exposes the two-step API without echoing the candidate or enabling its heartbeat before commit', async () => {
    const { now } = await pairedCamera();
    await ageCredential(31);
    const app = Fastify();
    const limiter = new RateLimiter();
    app.addHook('onClose', () => {
      limiter.close();
      return Promise.resolve();
    });
    registerDeviceRuntimeRoutes(app, {
      auth: {} as SessionAuth,
      householdEvents: {
        publish: () => undefined,
      } as unknown as HouseholdEventHub,
      signaling: {} as SignalingHub,
      store: store!,
      limiter,
    });
    const raw = generateToken();
    const oldHeader = { authorization: 'Bearer first-credential' };
    try {
      const invalid = await app.inject({
        method: 'POST',
        url: '/api/device/credential/prepare',
        headers: oldHeader,
        payload: { nextCredential: 'bad' },
      });
      expect(invalid.statusCode).toBe(400);
      const pending = await app.inject({
        method: 'POST',
        url: '/api/device/credential/prepare',
        headers: oldHeader,
        payload: { nextCredential: raw },
      });
      expect(pending.statusCode).toBe(201);
      expect(pending.headers['cache-control']).toBe('no-store');
      expect(pending.body).not.toContain(raw);
      const pendingHeartbeat = await app.inject({
        method: 'POST',
        url: '/api/device/heartbeat',
        headers: { authorization: 'Bearer ' + raw },
        payload: {},
      });
      expect(pendingHeartbeat.statusCode).toBe(401);
      const committed = await app.inject({
        method: 'POST',
        url: '/api/device/credential/commit',
        headers: { authorization: 'Bearer ' + raw },
      });
      expect(committed.statusCode).toBe(204);
      expect(committed.headers['cache-control']).toBe('no-store');
      expect(
        await store!.findDeviceByCredential(hashSecret(raw)),
      ).not.toBeNull();
      expect(
        await store!.findDeviceByCredential(hashSecret('first-credential')),
      ).toBeNull();
      expect(
        await store!.commitDeviceCredentialRotation({
          candidateHash: hashSecret(raw),
          now,
        }),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });
});
