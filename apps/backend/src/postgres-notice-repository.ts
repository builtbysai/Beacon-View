import type { MailPreferences } from './store-contract.js';
import type { Pool } from 'pg';

import type {
  AccountNotice,
  NewNotice,
  SavedNotice,
} from './store-contract.js';

const PREFERENCES = `COALESCE(u.camera_added_mail,u.optional_mail) AS "camera-added",
 COALESCE(u.camera_removed_mail,u.optional_mail) AS "camera-removed",
 COALESCE(u.member_removed_mail,u.optional_mail) AS "member-removed",
 COALESCE(u.guest_link_mail,u.optional_mail) AS "guest-link",
 u.drive_reminders AS "driveReminders", u.drive_restored AS "driveRestored"`;

const LATEST_ZONE = `(SELECT time_zone FROM browser_sessions
  WHERE user_id = u.id AND time_zone IS NOT NULL ORDER BY last_seen_at DESC LIMIT 1)`;

/** What the owner was told about by email, so "This wasn't me" can open that change. */
export class PostgresNoticeRepository {
  constructor(private readonly pool: Pool) {}

  /** For the account itself, or for whoever owns the household. */
  async add(input: NewNotice): Promise<SavedNotice | null> {
    const result = await this.pool.query<SavedNotice>(
      `WITH owner AS (
         SELECT u.id, u.email, ${PREFERENCES}, ${LATEST_ZONE} AS time_zone FROM users u
         WHERE u.id = COALESCE($1::uuid, (SELECT owner_id FROM households WHERE id = $2::uuid))
       ), made AS (
         INSERT INTO account_notices (user_id, kind, detail, browser)
         SELECT id, $3, $4::text[], $5 FROM owner RETURNING id, created_at
       )
       SELECT made.id, made.created_at AS at, owner.email,
              CASE $3 WHEN 'camera-added' THEN owner."camera-added"
                WHEN 'camera-removed' THEN owner."camera-removed"
                WHEN 'member-removed' THEN owner."member-removed"
                WHEN 'guest-link' THEN owner."guest-link"
                ELSE false END AS "optionalMail", owner.time_zone AS "timeZone"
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

  async mailPreferences(userId: string): Promise<MailPreferences> {
    const result = await this.pool.query<MailPreferences>(
      `SELECT ${PREFERENCES} FROM users u WHERE id=$1`,
      [userId],
    );
    if (!result.rows[0]) throw new Error('Mail preferences unavailable');
    return result.rows[0];
  }

  async setMailPreferences(
    userId: string,
    patch:
      | { [K in keyof MailPreferences]?: boolean | undefined }
      | { optional: boolean },
  ): Promise<void> {
    if ('optional' in patch) {
      await this.pool.query(
        `UPDATE users SET optional_mail=$2, camera_added_mail=NULL, camera_removed_mail=NULL,
      member_removed_mail=NULL, guest_link_mail=NULL, updated_at=now() WHERE id=$1`,
        [userId, patch.optional],
      );
      return;
    }
    await this.pool.query(
      `UPDATE users SET
      camera_added_mail=COALESCE($2,camera_added_mail),
      camera_removed_mail=COALESCE($3,camera_removed_mail),
      member_removed_mail=COALESCE($4,member_removed_mail),
      guest_link_mail=COALESCE($5,guest_link_mail),
      drive_reminders=COALESCE($6,drive_reminders),
      drive_restored=COALESCE($7,drive_restored), updated_at=now() WHERE id=$1`,
      [
        userId,
        patch['camera-added'],
        patch['camera-removed'],
        patch['member-removed'],
        patch['guest-link'],
        patch.driveReminders,
        patch.driveRestored,
      ],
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
