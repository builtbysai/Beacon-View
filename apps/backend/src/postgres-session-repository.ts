import type { Pool } from 'pg';
import type {
  BrowserSessionRecord,
  HouseholdAccessRecord,
  SessionRecord,
} from './store-contract.js';
import type { PostgresNotificationRepository } from './postgres-notification-repository.js';

type CreateSessionInput = {
  userId: string;
  householdId?: string;
  tokenHash: string;
  csrfHash: string;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  reauthenticatedAt?: Date;
  userAgent?: string | null | undefined;
  browserHash?: string | undefined;
  timeZone?: string | null | undefined;
};

const SESSION_TOUCH_INTERVAL_MS = 60_000;
const PURGE_AFTER_MS = 30 * 24 * 60 * 60 * 1_000;

export class PostgresSessionRepository {
  constructor(
    private readonly pool: Pool,
    private readonly notifications?: PostgresNotificationRepository,
  ) {}

  /** newBrowser: the account signed in before, but never from this browser. Sessions from before browsers were told
   * apart count as the same browser when they describe themselves the same way. */
  async create(input: CreateSessionInput): Promise<{ newBrowser: boolean }> {
    const result = await this.pool.query<{ newBrowser: boolean }>(
      `WITH before AS (
         SELECT count(*) > 0 AS any,
                count(*) FILTER (WHERE browser_hash = $9
                  OR (browser_hash IS NULL AND user_agent IS NOT DISTINCT FROM $8)) > 0 AS known
         FROM browser_sessions WHERE user_id = $1
       ), made AS (
         INSERT INTO browser_sessions
         (user_id, household_id, token_hash, csrf_hash, idle_expires_at, absolute_expires_at,
          reauthenticated_at, user_agent, browser_hash, time_zone)
         VALUES ($1, COALESCE($2, (SELECT id FROM households WHERE owner_id = $1)), $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id
       )
       SELECT before.any AND NOT before.known AS "newBrowser" FROM before, made`,
      [
        input.userId,
        input.householdId ?? null,
        input.tokenHash,
        input.csrfHash,
        input.idleExpiresAt,
        input.absoluteExpiresAt,
        input.reauthenticatedAt ?? new Date(),
        input.userAgent ?? null,
        input.browserHash ?? null,
        input.timeZone ?? null,
      ],
    );
    return { newBrowser: result.rows[0]?.newBrowser ?? false };
  }

  async noteTimeZone(id: string, timeZone: string): Promise<void> {
    await this.pool.query(
      `UPDATE browser_sessions SET time_zone = $2
       WHERE id = $1 AND time_zone IS DISTINCT FROM $2`,
      [id, timeZone],
    );
  }

  async findActive(
    tokenHash: string,
    now: Date,
  ): Promise<SessionRecord | null> {
    // Reading a session must not write one (V4): most requests only look.
    // The idle deadline is extended at most once a minute, which is far
    // finer than its seven days.
    const result = await this.pool.query<SessionRecord & { lastSeenAt: Date }>(
      `SELECT s.id, s.user_id AS "userId", u.email, u.avatar_url AS "avatarUrl",
              h.id AS "householdId", owned.id AS "ownedHouseholdId",
              m.role AS "role", s.token_hash AS "tokenHash",
              s.csrf_hash AS "csrfHash", s.idle_expires_at AS "idleExpiresAt",
              s.absolute_expires_at AS "absoluteExpiresAt",
              s.reauthenticated_at AS "reauthenticatedAt", s.revoked_at AS "revokedAt",
              s.last_seen_at AS "lastSeenAt"
       FROM browser_sessions s
       JOIN users u ON s.user_id = u.id
       JOIN household_members m ON m.household_id = s.household_id AND m.user_id = u.id
       JOIN households h ON h.id = m.household_id
       LEFT JOIN households owned ON owned.owner_id = u.id
       WHERE s.token_hash = $1
         AND m.status = 'active'
         AND (m.expires_at IS NULL OR m.expires_at > $2)
         AND s.revoked_at IS NULL AND s.idle_expires_at > $2
         AND s.absolute_expires_at > $2`,
      [tokenHash, now],
    );
    const row = result.rows[0];
    if (!row) return null;
    const { lastSeenAt, ...session } = row;
    if (now.getTime() - lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
      await this.pool.query(
        `UPDATE browser_sessions
         SET last_seen_at = $2::timestamptz,
             idle_expires_at = LEAST($2::timestamptz + interval '7 days', absolute_expires_at)
         WHERE id = $1 AND revoked_at IS NULL`,
        [session.id, now],
      );
    }
    return session;
  }

  /** Removes credentials that expired or were revoked more than thirty days
   * ago (V5): sessions, reset and verification tokens, pairing codes, guest
   * links and clip share links. Returns how many rows each table lost. */
  async purgeExpired(now: Date): Promise<Record<string, number>> {
    const cutoff = new Date(now.getTime() - PURGE_AFTER_MS);
    const deletes: Record<string, string> = {
      browserSessions: `DELETE FROM browser_sessions
        WHERE absolute_expires_at < $1 OR idle_expires_at < $1 OR revoked_at < $1`,
      emailVerificationTokens:
        'DELETE FROM email_verification_tokens WHERE expires_at < $1',
      passwordResetTokens:
        'DELETE FROM password_reset_tokens WHERE expires_at < $1',
      pairingCodes: 'DELETE FROM pairing_codes WHERE expires_at < $1',
      guestLinks: 'DELETE FROM guest_links WHERE expires_at < $1',
      recordingShareLinks:
        'DELETE FROM recording_share_links WHERE expires_at < $1',
      // Kept 90 days in all, as long as the activity they belong to.
      accountNotices:
        "DELETE FROM account_notices WHERE created_at < $1::timestamptz - interval '60 days'",
    };
    const counts: Record<string, number> = {};
    for (const [name, sql] of Object.entries(deletes)) {
      const result = await this.pool.query(sql, [cutoff]);
      counts[name] = result.rowCount ?? 0;
    }
    return counts;
  }

  async refreshReauthentication(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE browser_sessions SET reauthenticated_at = now()
       WHERE id = $1 AND revoked_at IS NULL`,
      [id],
    );
  }

  async revoke(id: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'UPDATE browser_sessions SET revoked_at = now() WHERE id = $1',
        [id],
      );
      await this.notifications?.revokeSession(client, id);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listActive(userId: string): Promise<BrowserSessionRecord[]> {
    const result = await this.pool.query<BrowserSessionRecord>(
      `SELECT id, created_at AS "createdAt", last_seen_at AS "lastSeenAt",
              absolute_expires_at AS "absoluteExpiresAt",
              user_agent AS "userAgent"
       FROM browser_sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND absolute_expires_at > now()
       ORDER BY last_seen_at DESC, id DESC`,
      [userId],
    );
    return result.rows;
  }

  async listHouseholds(
    userId: string,
    now: Date,
  ): Promise<HouseholdAccessRecord[]> {
    const result = await this.pool.query<HouseholdAccessRecord>(
      `SELECT h.id AS "householdId", h.name, m.role,
              m.expires_at AS "expiresAt"
       FROM household_members m
       JOIN households h ON h.id = m.household_id
       WHERE m.user_id = $1 AND m.status = 'active'
         AND (m.expires_at IS NULL OR m.expires_at > $2)
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
                lower(h.name), h.id`,
      [userId, now],
    );
    return result.rows;
  }

  async switchHousehold(
    userId: string,
    sessionId: string,
    householdId: string,
    now: Date,
  ): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE browser_sessions s SET household_id = $3, last_seen_at = $4
       WHERE s.id = $2 AND s.user_id = $1 AND s.revoked_at IS NULL
         AND s.idle_expires_at > $4 AND s.absolute_expires_at > $4
         AND EXISTS (
           SELECT 1 FROM household_members m
           WHERE m.user_id = $1 AND m.household_id = $3
             AND m.status = 'active'
             AND (m.expires_at IS NULL OR m.expires_at > $4)
         )`,
      [userId, sessionId, householdId, now],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async revokeAllOwned(userId: string, exceptId?: string): Promise<string[]> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{ id: string }>(
        `UPDATE browser_sessions SET revoked_at = now()
         WHERE user_id = $1 AND revoked_at IS NULL AND id IS DISTINCT FROM $2::uuid
         RETURNING id`,
        [userId, exceptId ?? null],
      );
      for (const row of result.rows) {
        await this.notifications?.revokeSession(client, row.id);
      }
      await client.query('COMMIT');
      return result.rows.map((row) => row.id);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async revokeOwned(userId: string, sessionId: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE browser_sessions SET revoked_at = now()
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
        [sessionId, userId],
      );
      if ((result.rowCount ?? 0) === 1)
        await this.notifications?.revokeSession(client, sessionId);
      await client.query('COMMIT');
      return (result.rowCount ?? 0) === 1;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
