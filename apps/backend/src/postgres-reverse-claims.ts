import { lockInstallation } from './installation-lock.js';
import { PostgresPairingRepository } from './postgres-pairing-repository.js';
import { PostgresAuditRepository } from './postgres-audit-repository.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { generatePairingCode, generateToken, hashSecret } from './security.js';
import { pendingClaim, transitionClaim } from './reverse-claim.js';

type BrowserProof = { id: string; installationId: string; proof: string };
type RequestBinding = {
  householdId: string;
  requesterId: string;
  name: string;
  sourceKey: string;
};

function proofHash(installationId: string, proof: string) {
  return hashSecret('reverse:v1:' + installationId + ':' + proof);
}

export class PostgresReverseClaims {
  constructor(private readonly pool: Pool) {}

  private async transaction<T>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async create(
    installationId: string,
    minutes: 5 | 10 | 15 = 5,
    previous?: Pick<BrowserProof, 'id' | 'proof'>,
  ) {
    const seconds = pendingClaim(0, minutes).expiresAt / 1000;
    const code = generatePairingCode();
    const proof = generateToken();
    return this.transaction(async (client) => {
      await lockInstallation(client, installationId);
      // Never remove the paired device. Its grant survives claim retention.
      await client.query(
        `DELETE FROM reverse_claims WHERE id IN (
           SELECT id FROM reverse_claims WHERE expires_at<=clock_timestamp()
           ORDER BY expires_at LIMIT 32 FOR UPDATE SKIP LOCKED
         )`,
      );
      const registered = await client.query(
        'SELECT 1 FROM cameras WHERE installation_id=$1',
        [installationId],
      );
      if (registered.rowCount) throw new Error('Pairing already pending');
      const active = await client.query<{ id: string }>(
        `SELECT id FROM reverse_claims WHERE installation_id=$1
         AND state IN ('pending','requested') FOR UPDATE`,
        [installationId],
      );
      if (active.rowCount) {
        const retired = await client.query(
          `UPDATE reverse_claims SET state=CASE WHEN expires_at<=clock_timestamp() THEN 'expired' ELSE 'cancelled' END,
            household_id=NULL, requester_id=NULL,name=NULL,source_key=NULL
           WHERE id=$1 AND (expires_at<=clock_timestamp() OR (id=$2 AND proof_hash=$3))`,
          [
            active.rows[0]!.id,
            previous?.id ?? null,
            previous ? proofHash(installationId, previous.proof) : null,
          ],
        );
        if (!retired.rowCount) throw new Error('Pairing already pending');
      }
      const result = await client.query<{ id: string; expiresAt: Date }>(
        `
        INSERT INTO reverse_claims(installation_id,code_hash,proof_hash,created_at,expires_at)
        SELECT $1,$2,$3,t,t+make_interval(secs=>$4) FROM (SELECT clock_timestamp() AS t) clock
        RETURNING id,expires_at AS "expiresAt"`,
        [
          installationId,
          hashSecret('reverse-code:v1:' + code),
          proofHash(installationId, proof),
          seconds,
        ],
      );
      return { ...result.rows[0]!, code, proof };
    });
  }

  // Scope the account side to the authenticated requester, even within a household.
  async status(
    identity:
      | BrowserProof
      | ({ id: string } & Pick<RequestBinding, 'householdId' | 'requesterId'>),
  ) {
    const local = 'proof' in identity;
    const scope = local
      ? 'r.id=$1 AND r.installation_id=$2 AND r.proof_hash=$3'
      : 'r.id=$1 AND r.household_id=$2 AND r.requester_id=$3';
    const result = await this.pool.query<{
      state: 'pending' | 'requested' | 'claimed';
      household: string | null;
      name: string | null;
      expiresAt: Date;
      match: string | null;
    }>(
      `SELECT r.state,h.name AS household,r.name,r.expires_at AS "expiresAt",
              CASE WHEN r.state IN ('requested','claimed') THEN upper(substr(r.id::text,1,8)) END AS match
       FROM reverse_claims r LEFT JOIN households h ON h.id=r.household_id
       WHERE ${scope} AND r.expires_at>clock_timestamp()
       AND (r.state='pending' OR (r.state IN ('requested','claimed') AND EXISTS (
         SELECT 1 FROM household_members m WHERE m.household_id=r.household_id
         AND m.user_id=r.requester_id AND m.status='active' AND m.role IN ('owner','admin')
         AND (m.expires_at IS NULL OR m.expires_at>clock_timestamp()))))`,
      local
        ? [
            identity.id,
            identity.installationId,
            proofHash(identity.installationId, identity.proof),
          ]
        : [identity.id, identity.householdId, identity.requesterId],
    );
    return result.rows[0] ?? null;
  }

  // The caller supplies the authenticated principal and validated registration fields.
  async request(code: string, binding: RequestBinding) {
    return this.transaction(async (client) => {
      const row = (
        await client.query<{ id: string; expiresAt: Date }>(
          `
        SELECT id,expires_at AS "expiresAt" FROM reverse_claims
        WHERE code_hash=$1 AND state='pending' FOR UPDATE`,
          [hashSecret('reverse-code:v1:' + code)],
        )
      ).rows[0];
      if (!row) return false;
      const member = await client.query(
        `SELECT 1 FROM household_members
        WHERE household_id=$1 AND user_id=$2 AND status='active' AND role IN ('owner','admin')
        AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE`,
        [binding.householdId, binding.requesterId],
      );
      const next = transitionClaim(
        { state: 'pending', expiresAt: row.expiresAt.getTime() },
        (
          await client.query<{ now: Date }>('SELECT clock_timestamp() AS now')
        ).rows[0]!.now.getTime(),
        { type: 'request', authorized: member.rowCount === 1, binding },
      );
      if (next?.state !== 'requested') return false;
      const updated = await client.query(
        `UPDATE reverse_claims SET state='requested',
        household_id=$2, requester_id=$3, source_key=$4, name=$5
        WHERE id=$1 AND expires_at>clock_timestamp()`,
        [
          row.id,
          binding.householdId,
          binding.requesterId,
          binding.sourceKey,
          binding.name,
        ],
      );
      return updated.rowCount === 1 ? row.id : false;
    });
  }

  async confirm(input: BrowserProof & { ipAddress: string; match: string }) {
    const binding = (
      await this.pool.query<{ requesterId: string; householdId: string }>(
        `SELECT requester_id AS "requesterId",household_id AS "householdId" FROM reverse_claims
       WHERE id=$1 AND installation_id=$2 AND proof_hash=$3 AND expires_at>clock_timestamp()
       AND state IN ('requested','claimed') AND upper(substr(id::text,1,8))=$4`,
        [
          input.id,
          input.installationId,
          proofHash(input.installationId, input.proof),
          input.match,
        ],
      )
    ).rows[0];
    return binding ? this.approve({ ...input, ...binding }) : null;
  }

  async approve(
    input: BrowserProof & {
      requesterId: string;
      householdId: string;
      ipAddress: string;
    },
  ) {
    return this.transaction(async (client) => {
      await lockInstallation(client, input.installationId);
      const row = (
        await client.query<{
          state: string;
          proof: string;
          name: string;
          source: string;
          expiresAt: Date;
        }>(
          `
        SELECT state,proof_hash AS proof,name,source_key AS source,expires_at AS "expiresAt" FROM reverse_claims
        WHERE id=$1 AND installation_id=$2 AND state IN ('requested','claimed') AND requester_id=$3 AND household_id=$4 FOR UPDATE`,
          [
            input.id,
            input.installationId,
            input.requesterId,
            input.householdId,
          ],
        )
      ).rows[0];
      if (!row) return null;
      const expected = Buffer.from(
        proofHash(input.installationId, input.proof),
      );
      const actual = Buffer.from(row.proof);
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      )
        return null;
      const member = await client.query(
        `SELECT 1 FROM household_members WHERE household_id=$1 AND user_id=$2
        AND status='active' AND role IN ('owner','admin') AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR SHARE`,
        [input.householdId, input.requesterId],
      );
      if (member.rowCount !== 1) return null;
      await client.query('SELECT id FROM households WHERE id=$1 FOR UPDATE', [
        input.householdId,
      ]);
      const audit = new PostgresAuditRepository(this.pool);
      const registrations = new PostgresPairingRepository(this.pool, audit);
      // Reconstruct only the same credential after a lost HTTP response.
      // A high-entropy browser proof never enters the database in plaintext.
      const credential = createHmac('sha256', input.proof)
        .update(
          'browser-enrollment:v1:' + input.id + ':' + input.installationId,
        )
        .digest('base64url');
      if (row.state === 'claimed') {
        const existing = await client.query<{
          deviceId: string;
          cameraId: string;
        }>(
          `SELECT d.public_device_id AS "deviceId", cs.public_camera_id AS "cameraId"
           FROM reverse_claims r JOIN cameras d ON d.id=r.device_id
           JOIN device_credentials dc ON dc.camera_id=d.id
           JOIN camera_sources cs ON cs.device_id=d.id AND cs.source_key=r.source_key
           WHERE r.id=$1 AND r.expires_at>clock_timestamp() AND d.household_id=r.household_id
             AND d.installation_id=r.installation_id AND d.revoked_at IS NULL
             AND dc.revoked_at IS NULL AND dc.credential_hash=$2 AND cs.removed_at IS NULL
             AND cs.enabled AND d.enabled AND NOT d.privacy_mode FOR SHARE OF d,dc,cs`,
          [input.id, hashSecret(credential)],
        );
        const device = existing.rows[0];
        return device ? { ...device, credential } : null;
      }
      const limit = await client.query(
        `SELECT 1 FROM cameras WHERE household_id=$1 AND created_at>clock_timestamp()-interval '1 hour' OFFSET 9 LIMIT 1`,
        [input.householdId],
      );
      if (limit.rowCount) return null;
      const existingDevice = await client.query(
        'SELECT 1 FROM cameras WHERE installation_id=$1',
        [input.installationId],
      );
      if (existingDevice.rowCount) return null;
      const { created, defaultCamera } = await registrations.insertDevice(
        client,
        {
          installationId: input.installationId,
          credentialHash: hashSecret(credential),
          name: row.name,
          ipAddress: input.ipAddress,
          now: new Date(),
          browserSources: [
            { sourceKey: row.source, name: row.name, facing: 'external' },
          ],
        },
        { householdId: input.householdId, createdByUserId: input.requesterId },
      );
      const consumed = await client.query(
        "UPDATE reverse_claims SET state='claimed',device_id=$2 WHERE id=$1 AND expires_at>clock_timestamp()",
        [input.id, created.id],
      );
      if (consumed.rowCount !== 1)
        throw new Error('Claim expired during enrollment');
      await audit.insert(client, {
        eventType: 'device_paired',
        householdId: input.householdId,
        userId: input.requesterId,
        cameraId: created.id,
        ipAddress: input.ipAddress,
        success: true,
        metadata: {
          cameraId: defaultCamera.rows[0]!.publicCameraId,
          deviceId: created.publicDeviceId,
          deviceName: created.name,
        },
      });
      return {
        credential,
        deviceId: created.publicDeviceId,
        cameraId: defaultCamera.rows[0]!.publicCameraId,
      };
    });
  }

  // The requesting administrator can withdraw only their own outstanding request.
  // The conditional update serializes against the camera's approval row lock.
  async withdraw(
    input: Pick<RequestBinding, 'requesterId' | 'householdId'> & { id: string },
  ) {
    const result = await this.pool.query(
      `UPDATE reverse_claims SET state='cancelled', household_id=NULL, requester_id=NULL,
        name=NULL, source_key=NULL
       WHERE id=$1 AND household_id=$2 AND requester_id=$3 AND state='requested'
       AND expires_at>clock_timestamp() AND EXISTS (
         SELECT 1 FROM household_members WHERE household_id=$2 AND user_id=$3
         AND status='active' AND role IN ('owner','admin')
         AND (expires_at IS NULL OR expires_at>clock_timestamp()))`,
      [input.id, input.householdId, input.requesterId],
    );
    return result.rowCount === 1;
  }

  async end(input: BrowserProof, action: 'cancel' | 'reject') {
    return this.transaction(async (client) => {
      const row = (
        await client.query<{ hash: string; state: string }>(
          `
        SELECT proof_hash AS hash,state FROM reverse_claims WHERE id=$1 AND installation_id=$2
        AND state IN ('pending','requested') FOR UPDATE`,
          [input.id, input.installationId],
        )
      ).rows[0];
      if (!row || (action === 'reject' && row.state !== 'requested'))
        return false;
      const expected = Buffer.from(
        proofHash(input.installationId, input.proof),
      );
      const actual = Buffer.from(row.hash);
      if (
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      )
        return false;
      const updated = await client.query(
        `UPDATE reverse_claims SET state=$2,household_id=NULL,requester_id=NULL,name=NULL,source_key=NULL
        WHERE id=$1 AND expires_at>clock_timestamp()`,
        [input.id, action === 'cancel' ? 'cancelled' : 'rejected'],
      );
      return updated.rowCount === 1;
    });
  }
}
