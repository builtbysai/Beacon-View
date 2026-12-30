import { lockInstallation } from './installation-lock.js';
import type { Pool, PoolClient } from 'pg';
import type { CameraSourceInput } from './store-contract.js';
import { PostgresAuditRepository } from './postgres-audit-repository.js';
import {
  DEVICE_REGISTRATION_RATE_LIMITED,
  type PairingRedemptionResult,
} from './store-contract.js';

type PairingRedemptionInput = {
  codeHash: string;
  credentialHash: string;
  installationId: string;
  ipAddress: string;
  name: string;
  now: Date;
  browserSources?: CameraSourceInput[];
};

export class PostgresPairingRepository {
  constructor(
    private readonly pool: Pool,
    private readonly audit: PostgresAuditRepository,
  ) {}

  async createCode(
    householdId: string,
    codeHash: string,
    expiresAt: Date,
    targetDeviceId?: string,
    createdByUserId?: string,
  ): Promise<string> {
    const result = await this.pool.query<{ id: string }>(
      `INSERT INTO pairing_codes (household_id, code_hash, expires_at, camera_id, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        householdId,
        codeHash,
        expiresAt,
        targetDeviceId ?? null,
        createdByUserId ?? null,
      ],
    );
    return result.rows[0]!.id;
  }

  async revokeCode(
    householdId: string,
    pairingCodeId: string,
    creatorId?: string,
  ): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE pairing_codes SET revoked_at = now()
       WHERE id = $1 AND household_id = $2 AND consumed_at IS NULL
         AND revoked_at IS NULL AND ($3::uuid IS NULL OR created_by_user_id=$3)`,
      [pairingCodeId, householdId, creatorId ?? null],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async redeem(
    input: PairingRedemptionInput,
  ): Promise<PairingRedemptionResult> {
    const client = await this.pool.connect();
    let pairingHouseholdId: string | undefined;
    try {
      await client.query('BEGIN');
      await lockInstallation(client, input.installationId);
      const code = await client.query<{
        id: string;
        householdId: string;
        targetDeviceId: string | null;
        createdByUserId: string | null;
      }>(
        `SELECT id, household_id AS "householdId", camera_id AS "targetDeviceId",
                created_by_user_id AS "createdByUserId"
         FROM pairing_codes
         WHERE code_hash = $1 AND expires_at > $2 AND consumed_at IS NULL
           AND revoked_at IS NULL FOR UPDATE`,
        [input.codeHash, input.now],
      );
      const pairingCode = code.rows[0];
      if (!pairingCode) {
        await this.audit.insert(client, {
          eventType: 'pairing_failed',
          ipAddress: input.ipAddress,
          metadata: { reason: 'invalid_or_expired' },
          success: false,
        });
        await client.query('COMMIT');
        return null;
      }
      pairingHouseholdId = pairingCode.householdId;
      if (input.browserSources && pairingCode.targetDeviceId) {
        await client.query('COMMIT');
        return null;
      }
      if (pairingCode.targetDeviceId) {
        const device = await client.query<{
          id: string;
          publicDeviceId: string;
          name: string;
        }>(
          `UPDATE cameras SET revoked_at = NULL, enabled = true, updated_at = now()
           WHERE id = $1 AND household_id = $2 AND installation_id = $3
           RETURNING id, public_device_id AS "publicDeviceId", name`,
          [
            pairingCode.targetDeviceId,
            pairingCode.householdId,
            input.installationId,
          ],
        );
        const reconnected = device.rows[0];
        if (!reconnected) {
          await this.audit.insert(client, {
            eventType: 'pairing_failed',
            householdId: pairingCode.householdId,
            ipAddress: input.ipAddress,
            metadata: { reason: 'reconnect_device_mismatch' },
            success: false,
          });
          await client.query('COMMIT');
          return null;
        }
        await client.query(
          'DELETE FROM device_credentials WHERE camera_id = $1',
          [reconnected.id],
        );
        await client.query(
          `INSERT INTO device_credentials (camera_id, credential_hash)
           VALUES ($1, $2)`,
          [reconnected.id, input.credentialHash],
        );
        const camera = await client.query<{ publicCameraId: string }>(
          `SELECT public_camera_id AS "publicCameraId" FROM camera_sources
           WHERE device_id = $1
           ORDER BY created_at LIMIT 1`,
          [reconnected.id],
        );
        await client.query(
          `UPDATE pairing_codes SET consumed_at = $2 WHERE id = $1`,
          [pairingCode.id, input.now],
        );
        await this.audit.insert(client, {
          cameraId: reconnected.id,
          eventType: 'device_reconnected',
          householdId: pairingCode.householdId,
          ipAddress: input.ipAddress,
          metadata: {
            deviceId: reconnected.publicDeviceId,
            deviceName: reconnected.name,
          },
          success: true,
        });
        await client.query('COMMIT');
        return {
          ...reconnected,
          publicCameraId: camera.rows[0]!.publicCameraId,
        };
      }
      const registrations = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM cameras
         WHERE household_id = $1
           AND created_at > $2::timestamptz - interval '1 hour'`,
        [pairingCode.householdId, input.now],
      );
      if ((registrations.rows[0]?.count ?? 0) >= 10) {
        await this.audit.insert(client, {
          eventType: 'pairing_failed',
          householdId: pairingCode.householdId,
          ipAddress: input.ipAddress,
          metadata: { reason: 'rate_limited' },
          success: false,
        });
        await client.query('COMMIT');
        return DEVICE_REGISTRATION_RATE_LIMITED;
      }
      const { created, defaultCamera } = await this.insertDevice(
        client,
        input,
        pairingCode,
      );
      await client.query(
        `UPDATE pairing_codes SET consumed_at = $2, camera_id = $3 WHERE id = $1`,
        [pairingCode.id, input.now, created.id],
      );
      await this.audit.insert(client, {
        cameraId: created.id,
        eventType: 'device_paired',
        householdId: pairingCode.householdId,
        ipAddress: input.ipAddress,
        metadata: {
          cameraId: defaultCamera.rows[0]!.publicCameraId,
          deviceId: created.publicDeviceId,
          deviceName: created.name,
        },
        success: true,
      });
      await client.query('COMMIT');
      return {
        ...created,
        publicCameraId: defaultCamera.rows[0]!.publicCameraId,
      };
    } catch (error) {
      await client.query('ROLLBACK');
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '23505'
      ) {
        await this.audit.audit({
          eventType: 'pairing_failed',
          ...(pairingHouseholdId ? { householdId: pairingHouseholdId } : {}),
          ipAddress: input.ipAddress,
          metadata: { reason: 'registration_conflict' },
          success: false,
        });
        return null;
      }
      throw error;
    } finally {
      client.release();
    }
  }
  async insertDevice(
    client: PoolClient,
    input: Omit<PairingRedemptionInput, 'codeHash'>,
    pairingCode: { householdId: string; createdByUserId: string | null },
  ) {
    const device = await client.query<{
      id: string;
      publicDeviceId: string;
      name: string;
    }>(
      `INSERT INTO cameras (household_id, installation_id, name, paired_by_user_id, platform, device_type)
         VALUES ($1, $2, $3, $4, $5, $5)
         RETURNING id, public_device_id AS "publicDeviceId", name`,
      [
        pairingCode.householdId,
        input.installationId,
        input.name,
        pairingCode.createdByUserId,
        input.browserSources ? 'browser' : 'android',
      ],
    );
    const created = device.rows[0]!;
    const defaultCamera = await client.query<{
      id: string;
      publicCameraId: string;
    }>(
      `INSERT INTO camera_sources
           (device_id, display_name, source_key, facing)
         VALUES ($1, $2, $3, $4)
         RETURNING id, public_camera_id AS "publicCameraId"`,
      [
        created.id,
        input.browserSources?.[0]?.name ?? created.name,
        input.browserSources?.[0]?.sourceKey ?? 'legacy-default',
        input.browserSources?.[0]?.facing ?? 'rear',
      ],
    );
    for (const source of input.browserSources?.slice(1) ?? []) {
      await client.query(
        `INSERT INTO camera_sources
             (device_id, display_name, source_key, facing)
           VALUES ($1, $2, $3, $4)`,
        [created.id, source.name, source.sourceKey, source.facing],
      );
    }
    // A viewer who pairs their own camera gets full access to it
    // immediately -- they set it up, so waiting on an admin to grant it
    // back to them would make "pair your own camera" pointless. Owner and
    // admin already see everything regardless of grants; guests can't
    // reach this code path at all (pairing requires viewer or higher).
    if (pairingCode.createdByUserId) {
      await client.query(
        `INSERT INTO camera_grants
             (household_id, member_id, camera_source_id, can_listen, can_talk, can_flip, can_pause)
           SELECT $1, m.id, $2, true, true, true, true
           FROM household_members m
           WHERE m.household_id = $1 AND m.user_id = $3
             AND m.status = 'active' AND m.role = 'viewer'
           ON CONFLICT (member_id, camera_source_id) DO NOTHING`,
        [
          pairingCode.householdId,
          defaultCamera.rows[0]!.id,
          pairingCode.createdByUserId,
        ],
      );
      if (input.browserSources) {
        await client.query(
          `INSERT INTO camera_grants
               (household_id, member_id, camera_source_id, can_listen, can_talk, can_flip, can_pause)
             SELECT $1, m.id, cs.id, true, true, true, true
             FROM household_members m
             JOIN camera_sources cs ON cs.device_id = $2 AND cs.removed_at IS NULL
             WHERE m.household_id = $1 AND m.user_id = $3
               AND m.status = 'active' AND m.role = 'viewer'
             ON CONFLICT (member_id, camera_source_id) DO NOTHING`,
          [pairingCode.householdId, created.id, pairingCode.createdByUserId],
        );
      }
    }
    // Notifications default to on for a newly paired device -- without
    // this row, listPreferences/scanNotificationPresence treat the device
    // as opted out until the owner visits Settings, so a first-time owner
    // who never opens Settings never gets motion/offline alerts at all.
    await client.query(
      `INSERT INTO notification_preferences
           (user_id, device_id, motion_enabled, offline_enabled)
         SELECT h.owner_id, $1, true, true
         FROM households h WHERE h.id = $2
         ON CONFLICT (user_id, device_id) DO NOTHING`,
      [created.id, pairingCode.householdId],
    );
    await client.query(
      `INSERT INTO device_credentials (camera_id, credential_hash)
         VALUES ($1, $2)`,
      [created.id, input.credentialHash],
    );
    return { created, defaultCamera };
  }
}
