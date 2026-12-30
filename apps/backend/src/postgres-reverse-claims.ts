import { timingSafeEqual } from 'node:crypto';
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

  async create(installationId: string, minutes: 5 | 10 | 15 = 5) {
    const seconds = pendingClaim(0, minutes).expiresAt / 1000;
    const code = generatePairingCode();
    const proof = generateToken();
    return this.transaction(async (client) => {
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [installationId],
      );
      await client.query(
        `UPDATE reverse_claims SET state='cancelled', household_id=NULL, requester_id=NULL,name=NULL,source_key=NULL
        WHERE installation_id=$1 AND state IN ('pending','requested')`,
        [installationId],
      );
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
      return updated.rowCount === 1;
    });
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
