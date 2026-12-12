import type { FailedLoginResult, UserCredentials, UserProfile, UserRepository } from "./user-repository";
import type { Pool } from "pg";

interface CredentialsRow {
  id: string;
  password_hash: string;
  status: "active" | "disabled";
  locked_until: Date | null;
  totp_enabled_at: Date | null;
}

interface ProfileRow {
  id: string;
  email: string;
  display_name: string;
  role_code: string;
  permissions: string[];
  all_apps: boolean;
  app_ids: string[];
  totp_enabled_at: Date | null;
  two_factor_required: boolean;
}

const CREDENTIALS_COLUMNS = "id, password_hash, status, locked_until, totp_enabled_at";

const FAILED_LOGIN_SQL = `
WITH policy AS (
  SELECT
    COALESCE((SELECT (value #>> '{}')::int FROM security_settings WHERE key = 'max_failed_logins'), 5) AS max_failed,
    COALESCE((SELECT (value #>> '{}')::int FROM security_settings WHERE key = 'lockout_minutes'), 15) AS lockout_minutes
),
target AS (
  SELECT id,
    CASE WHEN locked_until IS NOT NULL AND locked_until <= $2 THEN 1 ELSE failed_login_count + 1 END AS next_count
  FROM users WHERE id = $1 FOR UPDATE
)
UPDATE users u SET
  failed_login_count = t.next_count,
  locked_until = CASE
    WHEN t.next_count >= p.max_failed THEN $2::timestamptz + make_interval(mins => p.lockout_minutes)
    ELSE NULL
  END,
  updated_at = $2
FROM target t, policy p
WHERE u.id = t.id
RETURNING u.failed_login_count, u.locked_until`;

const PROFILE_SQL = `
SELECT
  u.id, u.email, u.display_name, r.code AS role_code, u.all_apps, u.totp_enabled_at,
  (
    r.require_2fa
    OR COALESCE((SELECT (value)::text = 'true' FROM security_settings WHERE key = 'require_2fa_all'), false)
  ) AS two_factor_required,
  ARRAY(
    SELECT permission FROM (
      SELECT permission FROM role_permissions WHERE role_id = u.role_id
      UNION
      SELECT permission FROM user_permission_overrides WHERE user_id = u.id AND effect = 'grant'
    ) allowed
    WHERE permission NOT IN (
      SELECT permission FROM user_permission_overrides WHERE user_id = u.id AND effect = 'revoke'
    )
    ORDER BY permission
  ) AS permissions,
  ARRAY(SELECT app_id::text FROM user_app_scope WHERE user_id = u.id ORDER BY app_id) AS app_ids
FROM users u
JOIN roles r ON r.id = u.role_id
WHERE u.id = $1 AND u.status = 'active'`;

function toCredentials(row: CredentialsRow): UserCredentials {
  return {
    id: row.id,
    passwordHash: row.password_hash,
    status: row.status,
    lockedUntil: row.locked_until,
    totpEnabled: row.totp_enabled_at !== null,
  };
}

export class PgUserRepository implements UserRepository {
  constructor(private readonly pool: Pool) {}

  async findCredentialsByEmail(email: string): Promise<UserCredentials | null> {
    const result = await this.pool.query<CredentialsRow>(`SELECT ${CREDENTIALS_COLUMNS} FROM users WHERE email = $1`, [
      email,
    ]);
    const row = result.rows[0];
    return row ? toCredentials(row) : null;
  }

  async findCredentialsById(userId: string): Promise<UserCredentials | null> {
    const result = await this.pool.query<CredentialsRow>(`SELECT ${CREDENTIALS_COLUMNS} FROM users WHERE id = $1`, [
      userId,
    ]);
    const row = result.rows[0];
    return row ? toCredentials(row) : null;
  }

  async recordFailedLogin(userId: string, now: Date): Promise<FailedLoginResult> {
    const result = await this.pool.query<{ failed_login_count: number; locked_until: Date | null }>(FAILED_LOGIN_SQL, [
      userId,
      now,
    ]);
    const row = result.rows[0];
    if (!row) throw new Error("recordFailedLogin: user not found");
    return { failedCount: row.failed_login_count, lockedUntil: row.locked_until };
  }

  async recordSuccessfulLogin(userId: string, now: Date): Promise<void> {
    await this.pool.query(
      "UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = $2, updated_at = $2 WHERE id = $1",
      [userId, now],
    );
  }

  async updatePassword(userId: string, passwordHash: string, now: Date): Promise<void> {
    await this.pool.query(
      `UPDATE users SET password_hash = $2, password_changed_at = $3, failed_login_count = 0, locked_until = NULL,
         updated_at = $3 WHERE id = $1`,
      [userId, passwordHash, now],
    );
  }

  async loadProfile(userId: string): Promise<UserProfile | null> {
    const result = await this.pool.query<ProfileRow>(PROFILE_SQL, [userId]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      roleCode: row.role_code,
      permissions: row.permissions,
      allApps: row.all_apps,
      appIds: row.app_ids,
      totpEnabled: row.totp_enabled_at !== null,
      twoFactorRequired: row.two_factor_required,
    };
  }
}
