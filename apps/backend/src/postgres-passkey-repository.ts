import type { Pool } from 'pg';

const CEREMONY_TTL_MS = 5 * 60_000;
const FRESH_AUTH_MS = 10 * 60_000;
const MAX_ACTIVE_PASSKEYS = 10;

export type CeremonyBinding =
  | { purpose: 'signin'; userId: null; sessionId: null }
  | { purpose: 'register' | 'reauth'; userId: string; sessionId: string };

type CeremonyScope = CeremonyBinding & {
  tokenHash: string;
  origin: string;
  rpId: string;
  now: Date;
};

export interface AccountPasskey {
  credentialId: string;
  rpId: string;
  userId: string;
  publicKey: Buffer;
  counter: number;
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  transports: string[];
  label: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

type PasskeyRow = Omit<AccountPasskey, 'counter'> & { counter: string };

const columns = `credential_id as "credentialId", rp_id as "rpId", user_id as "userId",
  public_key as "publicKey", counter, device_type as "deviceType", backed_up as "backedUp",
  transports, label, created_at as "createdAt", last_used_at as "lastUsedAt"`;

/** Persistence only. Callers must verify WebAuthn with the configured origin,
 * RP and public key before adding or using credentials. Never expose these rows
 * directly to the browser. */
export class PostgresPasskeyRepository {
  constructor(private readonly pool: Pool) {}

  async createCeremony(
    scope: CeremonyScope & { challenge: string },
  ): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO passkey_ceremonies
         (token_hash, challenge, purpose, user_id, session_id, origin, rp_id, expires_at, created_at)
       SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9
       WHERE ($3 = 'signin' AND $4::uuid IS NULL AND $5::uuid IS NULL)
          OR EXISTS (SELECT 1 FROM browser_sessions s WHERE s.id=$5 AND s.user_id=$4
             AND s.revoked_at IS NULL AND s.idle_expires_at>$9 AND s.absolute_expires_at>$9
             AND ($3 <> 'register' OR s.reauthenticated_at>$10))
       ON CONFLICT (token_hash) DO NOTHING`,
      [
        scope.tokenHash,
        scope.challenge,
        scope.purpose,
        scope.userId,
        scope.sessionId,
        scope.origin,
        scope.rpId,
        new Date(scope.now.getTime() + CEREMONY_TTL_MS),
        scope.now,
        new Date(scope.now.getTime() - FRESH_AUTH_MS),
      ],
    );
    return result.rowCount === 1;
  }

  /** Consume before verification, even if the later signature check fails.
   * A mismatched session/purpose/origin cannot consume another ceremony. */
  async consumeCeremony(scope: CeremonyScope): Promise<string | null> {
    const result = await this.pool.query<{ challenge: string }>(
      `DELETE FROM passkey_ceremonies c WHERE token_hash=$1 AND purpose=$2
       AND c.user_id IS NOT DISTINCT FROM $3::uuid AND c.session_id IS NOT DISTINCT FROM $4::uuid
       AND origin=$5 AND rp_id=$6 AND expires_at>$7
       AND (c.purpose='signin' OR EXISTS (SELECT 1 FROM browser_sessions s
           WHERE s.id=c.session_id AND s.user_id=c.user_id AND s.revoked_at IS NULL
           AND s.idle_expires_at>$7 AND s.absolute_expires_at>$7
           AND (c.purpose<>'register' OR s.reauthenticated_at>$8)))
       RETURNING challenge`,
      [
        scope.tokenHash,
        scope.purpose,
        scope.userId,
        scope.sessionId,
        scope.origin,
        scope.rpId,
        scope.now,
        new Date(scope.now.getTime() - FRESH_AUTH_MS),
      ],
    );
    return result.rows[0]?.challenge ?? null;
  }

  async purgeExpiredCeremonies(now: Date): Promise<number> {
    return (
      (
        await this.pool.query(
          'DELETE FROM passkey_ceremonies WHERE expires_at <= $1',
          [now],
        )
      ).rowCount ?? 0
    );
  }

  async findActive(
    credentialId: string,
    rpId: string,
  ): Promise<AccountPasskey | null> {
    const row = (
      await this.pool.query<PasskeyRow>(
        `SELECT ${columns} FROM account_passkeys WHERE credential_id=$1 AND rp_id=$2 AND revoked_at IS NULL`,
        [credentialId, rpId],
      )
    ).rows[0];
    return row ? { ...row, counter: Number(row.counter) } : null;
  }

  async hasActive(userId: string, rpId: string): Promise<boolean> {
    const result = await this.pool.query<{ active: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM account_passkeys WHERE user_id=$1 AND rp_id=$2 AND revoked_at IS NULL) AS active',
      [userId, rpId],
    );
    return result.rows[0]?.active ?? false;
  }
  async listActive(userId: string, rpId: string): Promise<AccountPasskey[]> {
    const result = await this.pool.query<PasskeyRow>(
      `SELECT ${columns} FROM account_passkeys WHERE user_id=$1 AND rp_id=$2 AND revoked_at IS NULL ORDER BY created_at,credential_id`,
      [userId, rpId],
    );
    return result.rows.map((row) => ({ ...row, counter: Number(row.counter) }));
  }

  /** Serializes enrollment per user; verifies the session is still fresh
   * immediately before insertion and never overwrites a credential ID. */
  async insertVerified(
    input: Omit<AccountPasskey, 'createdAt' | 'lastUsedAt'> & {
      sessionId: string;
      now: Date;
    },
  ): Promise<'added' | 'unauthorized' | 'limit' | 'duplicate'> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const valid = await client.query(
        `SELECT u.id FROM users u JOIN browser_sessions s ON s.user_id=u.id
        WHERE u.id=$1 AND s.id=$2 AND s.revoked_at IS NULL AND s.idle_expires_at>$3 AND s.absolute_expires_at>$3
        AND s.reauthenticated_at>$4 FOR UPDATE OF u,s`,
        [
          input.userId,
          input.sessionId,
          input.now,
          new Date(input.now.getTime() - FRESH_AUTH_MS),
        ],
      );
      if (valid.rowCount !== 1) {
        await client.query('ROLLBACK');
        return 'unauthorized';
      }
      const count = await client.query<{ count: string }>(
        'SELECT count(*) FROM account_passkeys WHERE user_id=$1 AND rp_id=$2 AND revoked_at IS NULL',
        [input.userId, input.rpId],
      );
      if (Number(count.rows[0]!.count) >= MAX_ACTIVE_PASSKEYS) {
        await client.query('ROLLBACK');
        return 'limit';
      }
      const result = await client.query(
        `INSERT INTO account_passkeys
        (credential_id,user_id,public_key,counter,device_type,backed_up,transports,label,created_at,rp_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (credential_id) DO NOTHING`,
        [
          input.credentialId,
          input.userId,
          input.publicKey,
          input.counter,
          input.deviceType,
          input.backedUp,
          input.transports,
          input.label,
          input.now,
          input.rpId,
        ],
      );
      await client.query('COMMIT');
      return result.rowCount === 1 ? 'added' : 'duplicate';
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Called only after signature verification. A concurrent counter advance or
   * revocation must not produce another successful authentication. Synced keys
   * that report zero for both counters are valid; challenges are still one-use. */
  async recordVerifiedAuthentication(input: {
    credentialId: string;
    rpId: string;
    userId: string;
    expectedCounter: number;
    newCounter: number;
    backedUp: boolean;
    now: Date;
  }): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE account_passkeys SET counter=$4,backed_up=$5,last_used_at=$6
      WHERE credential_id=$1 AND user_id=$2 AND counter=$3 AND rp_id=$7 AND revoked_at IS NULL
      AND ($4>counter OR ($4=0 AND counter=0))`,
      [
        input.credentialId,
        input.userId,
        input.expectedCounter,
        input.newCounter,
        input.backedUp,
        input.now,
        input.rpId,
      ],
    );
    return result.rowCount === 1;
  }

  async revoke(input: {
    credentialId: string;
    rpId: string;
    userId: string;
    sessionId: string;
    now: Date;
  }): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE account_passkeys p SET revoked_at=$4
      WHERE p.credential_id=$1 AND p.user_id=$2 AND p.rp_id=$6 AND p.revoked_at IS NULL
      AND EXISTS (SELECT 1 FROM browser_sessions s WHERE s.id=$3 AND s.user_id=$2
      AND s.revoked_at IS NULL AND s.idle_expires_at>$4 AND s.absolute_expires_at>$4 AND s.reauthenticated_at>$5)`,
      [
        input.credentialId,
        input.userId,
        input.sessionId,
        input.now,
        new Date(input.now.getTime() - FRESH_AUTH_MS),
        input.rpId,
      ],
    );
    return result.rowCount === 1;
  }
}
