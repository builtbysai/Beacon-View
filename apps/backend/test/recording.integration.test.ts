import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { hashSecret } from '../src/security.js';
import { PostgresStore } from '../src/store.js';
import { resetTestDatabase, testDatabaseUrl } from './test-database.js';

const databaseUrl = testDatabaseUrl();
const store = databaseUrl ? new PostgresStore(databaseUrl) : null;

describe.skipIf(!store)('recording persistence', () => {
  beforeEach(async () => resetTestDatabase(store!.pool));
  afterAll(async () => store?.close());

  async function setupRecording() {
    const owner = await store!.createAccount(
      'recordings@example.com',
      'irrelevant-test-hash',
      '127.0.0.1',
    );
    await store!.createPairingCode(
      owner.householdId,
      hashSecret('RECORDING1'),
      new Date(Date.now() + 60_000),
    );
    const device = await store!.redeemPairingCode({
      codeHash: hashSecret('RECORDING1'),
      credentialHash: hashSecret('recording-device-credential'),
      installationId: randomUUID(),
      ipAddress: '127.0.0.1',
      name: 'Recording camera',
      now: new Date(),
    });
    if (!device || typeof device === 'string')
      throw new Error('Expected device');
    const camera = await store!.findAccessibleCamera(
      owner.householdId,
      owner.id,
      'owner',
      device.publicCameraId,
    );
    expect(camera).not.toBeNull();

    const recording = await store!.createRecordingRequest({
      cameraSourceId: camera!.cameraId,
      householdId: owner.householdId,
      userId: owner.id,
    });
    if (!camera || !recording) throw new Error('Recording setup failed');
    return { owner, camera, device, recording };
  }

  it('commits exactly one outcome when upload completion races timeout recovery', async () => {
    const { owner, recording } = await setupRecording();
    await store!.pool.query(
      "UPDATE recordings SET status='uploading', updated_at=now()-interval '3 hours' WHERE id=$1",
      [recording.id],
    );
    const [completed, recovered] = await Promise.all([
      store!.completeRecordingUpload({
        recordingId: recording.id,
        providerFileId: randomUUID(),
        userId: owner.id,
        ipAddress: '127.0.0.1',
      }),
      store!.recoverStaleRecordings(new Date()),
    ]);
    expect(Number(completed) + recovered).toBe(1);
    const result = await store!.pool.query(
      `SELECT r.status, a.event_type FROM recordings r JOIN audit_events a ON a.metadata->>'recordingId'=r.id::text
       WHERE r.id=$1 AND a.event_type IN ('recording_failed','recording_available')`,
      [recording.id],
    );
    expect(result.rows).toEqual([
      completed
        ? { status: 'available', event_type: 'recording_available' }
        : { status: 'failed', event_type: 'recording_failed' },
    ]);
  });

  it('audits each expired phase once at the supplied cutoff under concurrent sweeps', async () => {
    const { owner, camera, device, recording } = await setupRecording();
    const sweep = new Date('2031-04-01T12:00:00.123Z');
    const source = await store!.pool.query<{ display_name: string }>(
      'SELECT display_name FROM camera_sources WHERE id=$1',
      [camera.cameraId],
    );
    const cases = [
      ['requested', 900001, true],
      ['recording', 900001, true],
      ['uploading', 7200001, true],
      ['requested', 900000, false],
      ['recording', 899999, false],
      ['uploading', 7200000, false],
      ['available', 9000000, false],
      ['failed', 9000000, false],
      ['deleted', 9000000, false],
      ['requested', 9000000, false],
    ] as const;
    await store!.pool.query('UPDATE recordings SET updated_at=$1 WHERE id=$2', [
      sweep,
      recording.id,
    ]);
    const rows = [];
    for (const [status, age, expires] of cases) {
      const updated = new Date(sweep.getTime() - age);
      const result = await store!.pool.query<{ id: string }>(
        `INSERT INTO recordings (household_id,camera_source_id,created_by_user_id,status,updated_at,deleted_at)
         VALUES ($1,$2,$3,$4,$5,CASE WHEN $4='deleted' OR $6 THEN $5::timestamptz END) RETURNING id`,
        [
          owner.householdId,
          camera.cameraId,
          owner.id,
          status,
          updated,
          status === 'requested' && age === 9000000,
        ],
      );
      rows.push({
        id: result.rows[0]!.id,
        status: expires ? 'failed' : status,
        updated_at: expires ? sweep : updated,
        expires,
      });
    }
    const counts = await Promise.all([
      store!.recoverStaleRecordings(sweep),
      store!.recoverStaleRecordings(sweep),
    ]);
    expect(counts.sort()).toEqual([0, 3]);
    const actual = await store!.pool.query(
      'SELECT id,status,updated_at FROM recordings WHERE id <> $1',
      [recording.id],
    );
    expect(actual.rows).toHaveLength(rows.length);
    for (const row of rows) {
      expect(actual.rows).toContainEqual({
        id: row.id,
        status: row.status,
        updated_at: row.updated_at,
      });
    }
    const events = await store!.pool.query(
      "SELECT metadata, household_id FROM audit_events WHERE event_type='recording_failed'",
    );
    expect(events.rows).toHaveLength(3);
    for (const row of rows.filter((r) => r.expires)) {
      expect(events.rows).toContainEqual({
        household_id: owner.householdId,
        metadata: {
          reason: 'timeout',
          recordingId: row.id,
          cameraId: device.publicCameraId,
          cameraName: source.rows[0]!.display_name,
          deviceId: device.publicDeviceId,
          deviceName: 'Recording camera',
        },
      });
    }
  });

  it('creates, lists, and soft-deletes a household-scoped request', async () => {
    const { owner, camera, device, recording } = await setupRecording();
    expect(recording).toMatchObject({
      cameraId: device.publicCameraId,
      status: 'requested',
    });
    expect(
      await store!.listRecordings(owner.householdId, [camera.cameraId]),
    ).toHaveLength(1);
    expect(
      await store!.listRecordings(randomUUID(), [camera.cameraId]),
    ).toHaveLength(0);

    // If the Activity event cannot be written, the recording does not change.
    await store!.pool.query(
      `ALTER TABLE audit_events ADD CONSTRAINT refuse_failures
       CHECK (event_type <> 'recording_failed') NOT VALID`,
    );
    try {
      await expect(
        store!.markOwnerRecordingFailed(
          owner.householdId,
          owner.id,
          recording.id,
          'capture_failed',
          '127.0.0.1',
        ),
      ).rejects.toThrow('refuse_failures');
    } finally {
      await store!.pool.query(
        'ALTER TABLE audit_events DROP CONSTRAINT refuse_failures',
      );
    }
    expect(
      await store!.listRecordings(owner.householdId, [camera.cameraId]),
    ).toEqual([expect.objectContaining({ status: 'requested' })]);

    await store!.pool.query(`UPDATE recordings SET updated_at=$2 WHERE id=$1`, [
      recording.id,
      new Date(Date.now() - 16 * 60_000),
    ]);
    await store!.pool.query(
      `ALTER TABLE audit_events ADD CONSTRAINT refuse_timeouts
       CHECK (event_type <> 'recording_failed') NOT VALID`,
    );
    try {
      await expect(
        store!.recoverStaleRecordings(new Date()),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'refuse_timeouts',
      });
    } finally {
      await store!.pool.query(
        'ALTER TABLE audit_events DROP CONSTRAINT refuse_timeouts',
      );
    }
    expect(await store!.recoverStaleRecordings(new Date())).toBe(1);
    expect(await store!.recoverStaleRecordings(new Date())).toBe(0);
    const events = await store!.pool.query(
      `SELECT user_id, household_id, metadata->>'reason' AS reason FROM audit_events
       WHERE event_type='recording_failed' AND metadata->>'recordingId'=$1`,
      [recording.id],
    );
    expect(events.rows).toEqual([
      { user_id: null, household_id: owner.householdId, reason: 'timeout' },
    ]);
    expect(
      await store!.listRecordings(owner.householdId, [camera.cameraId]),
    ).toEqual([expect.objectContaining({ status: 'failed' })]);

    expect(
      await store!.deleteRecording(owner.householdId, recording.id, {
        userId: owner.id,
      }),
    ).toBe(true);
    expect(
      await store!.listRecordings(owner.householdId, [camera.cameraId]),
    ).toHaveLength(0);

    const uploaded = await store!.createRecordingRequest({
      cameraSourceId: camera.cameraId,
      householdId: owner.householdId,
      userId: owner.id,
    });
    const claim = await store!.beginOwnerRecordingUpload({
      byteSize: 1_024,
      checksumSha256: 'a'.repeat(64),
      durationMs: 5_000,
      encryptionDataKeyCiphertext: Buffer.alloc(48),
      encryptionDataKeyIv: Buffer.alloc(12),
      encryptionIv: Buffer.alloc(12),
      householdId: owner.householdId,
      mimeType: 'video/webm',
      recordingId: uploaded!.id,
      userId: owner.id,
    });
    expect(claim).toMatchObject({
      byteSize: 1_024,
      mimeType: 'video/webm',
      recordingId: uploaded!.id,
    });
    expect(
      await store!.completeRecordingUpload({
        providerFileId: 'drive-file-for-recording-test',
        recordingId: uploaded!.id,
        userId: owner.id,
        ipAddress: '127.0.0.1',
      }),
    ).toBe(true);
    expect(
      await store!.listRecordings(owner.householdId, [camera.cameraId]),
    ).toEqual([expect.objectContaining({ status: 'available' })]);
    const deletion = await store!.beginAvailableRecordingDeletion(
      owner.householdId,
      uploaded!.id,
    );
    expect(deletion).toMatchObject({
      providerFileId: 'drive-file-for-recording-test',
      recordingId: uploaded!.id,
    });
    expect(
      await store!.finishRecordingDeletion(owner.householdId, uploaded!.id, {
        userId: owner.id,
      }),
    ).toBe(true);
    expect(
      await store!.listRecordings(owner.householdId, [camera.cameraId]),
    ).toHaveLength(0);
  });

  it('lets the recording camera itself complete a device-initiated upload', async () => {
    const owner = await store!.createAccount(
      'device-recordings@example.com',
      'irrelevant-test-hash',
      '127.0.0.1',
    );
    await store!.createPairingCode(
      owner.householdId,
      hashSecret('RECORDING2'),
      new Date(Date.now() + 60_000),
    );
    const device = await store!.redeemPairingCode({
      codeHash: hashSecret('RECORDING2'),
      credentialHash: hashSecret('device-recording-credential'),
      installationId: randomUUID(),
      ipAddress: '127.0.0.1',
      name: 'Device-triggered camera',
      now: new Date(),
    });
    if (!device || typeof device === 'string')
      throw new Error('Expected device');
    const camera = await store!.findAccessibleCamera(
      owner.householdId,
      owner.id,
      'owner',
      device.publicCameraId,
    );
    const requested = await store!.createRecordingRequest({
      cameraSourceId: camera!.cameraId,
      householdId: owner.householdId,
      userId: owner.id,
    });

    // No browser session exists at all here -- only the device's own
    // credential -- exactly the motion-triggered scenario ADR 0051 requires.
    const claim = await store!.beginRecordingUpload({
      byteSize: 2_048,
      checksumSha256: 'b'.repeat(64),
      credentialHash: hashSecret('device-recording-credential'),
      durationMs: 8_000,
      encryptionDataKeyCiphertext: Buffer.alloc(48),
      encryptionDataKeyIv: Buffer.alloc(12),
      encryptionIv: Buffer.alloc(12),
      mimeType: 'video/mp4',
      recordingId: requested!.id,
    });
    expect(claim).toMatchObject({
      byteSize: 2_048,
      mimeType: 'video/mp4',
      recordingId: requested!.id,
      userId: owner.id,
    });

    expect(
      await store!.getRecordingUploadClaimByCredential(
        hashSecret('wrong-credential'),
        requested!.id,
      ),
    ).toBeNull();
    const claimByCredential = await store!.getRecordingUploadClaimByCredential(
      hashSecret('device-recording-credential'),
      requested!.id,
    );
    expect(claimByCredential).toMatchObject({
      byteSize: 2_048,
      mimeType: 'video/mp4',
      recordingId: requested!.id,
      userId: owner.id,
    });

    expect(
      await store!.completeRecordingUpload({
        providerFileId: 'drive-file-for-device-recording-test',
        recordingId: requested!.id,
        userId: owner.id,
        ipAddress: '127.0.0.1',
      }),
    ).toBe(true);
    expect(
      await store!.listRecordings(owner.householdId, [camera!.cameraId]),
    ).toEqual([expect.objectContaining({ status: 'available' })]);

    // A revoked credential can no longer claim a still-pending upload.
    const second = await store!.createRecordingRequest({
      cameraSourceId: camera!.cameraId,
      householdId: owner.householdId,
      userId: owner.id,
    });
    await store!.beginRecordingUpload({
      byteSize: 4_096,
      checksumSha256: 'c'.repeat(64),
      credentialHash: hashSecret('device-recording-credential'),
      durationMs: 3_000,
      encryptionDataKeyCiphertext: Buffer.alloc(48),
      encryptionDataKeyIv: Buffer.alloc(12),
      encryptionIv: Buffer.alloc(12),
      mimeType: 'video/mp4',
      recordingId: second!.id,
    });
    await store!.pool.query(
      `UPDATE device_credentials SET revoked_at = now() WHERE credential_hash = $1`,
      [hashSecret('device-recording-credential')],
    );
    expect(
      await store!.getRecordingUploadClaimByCredential(
        hashSecret('device-recording-credential'),
        second!.id,
      ),
    ).toBeNull();
  });
});
