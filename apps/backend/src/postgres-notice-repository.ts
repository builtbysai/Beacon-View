import type { Pool } from 'pg';

import type {
  AccountNotice,
  NewNotice,
  SavedNotice,
} from './store-contract.js';

const LATEST_ZONE = `(SELECT time_zone FROM browser_sessions
  WHERE user_id = u.id AND time_zone IS NOT NULL ORDER BY last_seen_at DESC LIMIT 1)`;

/** What the owner was told about by email, so "This wasn't me" can open that change. */
export class PostgresNoticeRepository {
  constructor(private readonly pool: Pool) {}

  /** For the account itself, or for whoever owns the household. */
  async add(input: NewNotice): Promise<SavedNotice | null> {
    const result = await this.pool.query<SavedNotice>(
      `WITH owner AS (
         SELECT u.id, u.email, u.optional_mail, ${LATEST_ZONE} AS time_zone FROM users u
         WHERE u.id = COALESCE($1::uuid, (SELECT owner_id FROM households WHERE id = $2::uuid))
       ), made AS (
         INSERT INTO account_notices (user_id, kind, detail, browser)
         SELECT id, $3, $4::text[], $5 FROM owner RETURNING id, created_at
       )
       SELECT made.id, made.created_at AS at, owner.email,
              owner.optional_mail AS "optionalMail", owner.time_zone AS "timeZone"
       FROM owner, made`,
      [
        input.userId ?? null,
        input.householdId ?? null,
        input.kind,
        input.detail,
        input.browser,
      ],
    );
    return result.rows[0] ?? null;
  }

  async find(userId: string, id: string): Promise<AccountNotice | null> {
    const result = await this.pool.query<AccountNotice>(
      `SELECT kind, detail, browser, created_at AS at FROM account_notices
       WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    return result.rows[0] ?? null;
  }

  async optionalMail(userId: string): Promise<boolean> {
    const result = await this.pool.query<{ optional: boolean }>(
      'SELECT optional_mail AS optional FROM users WHERE id = $1',
      [userId],
    );
    return result.rows[0]?.optional ?? true;
  }

  async setOptionalMail(userId: string, optional: boolean): Promise<void> {
    await this.pool.query(
      'UPDATE users SET optional_mail = $2, updated_at = now() WHERE id = $1',
      [userId, optional],
    );
  }

  /** The zone the account's newest browser reported, for times in an email nobody asked for. */
  async timeZone(userId: string): Promise<string | null> {
    const result = await this.pool.query<{ zone: string | null }>(
      `SELECT ${LATEST_ZONE} AS zone FROM users u WHERE u.id = $1`,
      [userId],
    );
    return result.rows[0]?.zone ?? null;
  }
}
