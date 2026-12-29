import { computeEffectivePermissions } from "@adintel/shared";

import type { FailedLoginResult, LockState, UserCredentials, UserProfile, UserRepository } from "./user-repository";
import type { RoleLevel } from "@adintel/shared";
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
  avatar: string | null;
  role_code: string;
  role_level: RoleLevel;
  role_permissions: string[];
  grants: string[];
  revokes: string[];
  all_apps: boolean;
  app_ids: string[];
  totp_enabled_at: Date | null;
  two_factor_required: boolean;
}

const CREDENTIALS_COLUMNS = "id, password_hash, status, locked_until, totp_enabled_at";

const POLICY_CTE = `
policy AS (
  SELECT
    COALESCE((SELECT (value #>> '{}')::int FROM security_settings WHERE key = 'max_failed_logins'), 5) AS max_failed,
    COALESCE((SELECT (value #>> '{}')::int FROM security_settings WHERE key = 'lockout_minutes'), 15) AS lockout_minutes
)`;

// Row lock via FOR UPDATE serialises concurrent attempts; the CTE re-reads the latest row version after waiting.
const BEGIN_ATTEMPT_SQL = `
WITH ${POLICY_CTE},
target AS (
  SELECT id, failed_login_count AS failed, locked_until,
    (locked_until IS NOT NULL AND locked_until > $2) AS lock_active,
    (locked_until IS NOT NULL AND locked_until <= $2) AS lock_expired
  FROM users WHERE id = $1 FOR UPDATE
)
UPDATE users u SET
  failed_login_count = CASE
    WHEN t.lock_active THEN t.failed
    WHEN t.lock_expired THEN 1
    WHEN t.failed >= p.max_failed THEN t.failed
    ELSE t.failed + 1
  END,
  locked_until = CASE
    WHEN t.lock_active THEN t.locked_until
    WHEN NOT t.lock_expired AND t.failed >= p.max_failed THEN $2::timestamptz + make_interval(mins => p.lockout_minutes)
    ELSE NULL
  END,
  updated_at = $2
FROM target t, policy p
WHERE u.id = t.id
RETURNING u.locked_until`;

const FAILED_LOGIN_SQL = `
WITH ${POLICY_CTE},
target AS (SELECT id FROM users WHERE id = $1 FOR UPDATE)
UPDATE users u SET
  locked_until = CASE
    WHEN u.locked_until IS NOT NULL AND u.locked_until > $2 THEN u.locked_until
    WHEN u.failed_login_count >= p.max_failed THEN $2::timestamptz + make_interval(mins => p.lockout_minutes)
    ELSE NULL
  END,
  updated_at = $2
FROM target t, policy p
WHERE u.id = t.id
RETURNING u.failed_login_count, u.locked_until`;

const CORRECT_PASSWORD_SQL = `
WITH target AS (
  SELECT id, (locked_until IS NOT NULL AND locked_until > $2) AS lock_active FROM users WHERE id = $1 FOR UPDATE
)
UPDATE users u SET
  failed_login_count = CASE WHEN t.lock_active THEN u.failed_login_count ELSE 0 END,
  locked_until = CASE WHEN t.lock_active THEN u.locked_until ELSE NULL END,
  last_login_at = CASE WHEN NOT t.lock_active AND $3 THEN $2 ELSE u.last_login_at END,
  updated_at = $2
FROM target t
WHERE u.id = t.id
RETURNING u.locked_until`;

const UPDATE_PASSWORD_SQL = `
WITH target AS (
  SELECT id, (locked_until IS NOT NULL AND locked_until > $3) AS lock_active FROM users WHERE id = $1 FOR UPDATE
)
UPDATE users u SET
  password_hash = CASE WHEN t.lock_active THEN u.password_hash ELSE $2 END,
  password_changed_at = CASE WHEN t.lock_active THEN u.password_changed_at ELSE $3 END,
  failed_login_count = CASE WHEN t.lock_active THEN u.failed_login_count ELSE 0 END,
  locked_until = CASE WHEN t.lock_active THEN u.locked_until ELSE NULL END,
  updated_at = $3
FROM target t
WHERE u.id = t.id
RETURNING u.locked_until`;

const PROFILE_SQL = `
SELECT
  u.id, u.email, u.display_name, u.avatar, r.code AS role_code, r.level AS role_level, u.all_apps, u.totp_enabled_at,
  (
    r.require_2fa
    OR COALESCE((SELECT (value)::text = 'true' FROM security_settings WHERE key = 'require_2fa_all'), false)
  ) AS two_factor_required,
  ARRAY(SELECT permission FROM role_permissions WHERE role_id = u.role_id) AS role_permissions,
  ARRAY(SELECT permission FROM user_permission_overrides WHERE user_id = u.id AND effect = 'grant') AS grants,
  ARRAY(SELECT permission FROM user_permission_overrides WHERE user_id = u.id AND effect = 'revoke') AS revokes,
  ARRAY(SELECT app_id::text FROM user_app_scope WHERE user_id = u.id ORDER BY app_id) AS app_ids
FROM users u
JOIN roles r ON r.id = u.role_id
WHERE u.id = $1 AND u.status = 'active'`;

function toLockState(row: { locked_until: Date | null } | undefined, operation: string): LockState {
  if (!row) throw new Error(`${operation}: user not found`);
  return row.locked_until === null ? { locked: false } : { locked: true, lockedUntil: row.locked_until };
}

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
    const result = await this.pool.query<CredentialsRow>(
      `SELECT ${CREDENTIALS_COLUMNS} FROM users WHERE email = $1 AND deleted_at IS NULL`,
      [email],
    );
    const row = result.rows[0];
    return row ? toCredentials(row) : null;
  }

  async findCredentialsById(userId: string): Promise<UserCredentials | null> {
    const result = await this.pool.query<CredentialsRow>(
      `SELECT ${CREDENTIALS_COLUMNS} FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [userId],
    );
    const row = result.rows[0];
    return row ? toCredentials(row) : null;
  }

  async beginPasswordAttempt(userId: string, now: Date): Promise<LockState> {
    const result = await this.pool.query<{ locked_until: Date | null }>(BEGIN_ATTEMPT_SQL, [userId, now]);
    return toLockState(result.rows[0], "beginPasswordAttempt");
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

  async recordCorrectPassword(userId: string, now: Date, signedIn: boolean): Promise<LockState> {
    const result = await this.pool.query<{ locked_until: Date | null }>(CORRECT_PASSWORD_SQL, [userId, now, signedIn]);
    return toLockState(result.rows[0], "recordCorrectPassword");
  }

  async updatePassword(userId: string, passwordHash: string, now: Date): Promise<LockState> {
    const result = await this.pool.query<{ locked_until: Date | null }>(UPDATE_PASSWORD_SQL, [
      userId,
      passwordHash,
      now,
    ]);
    return toLockState(result.rows[0], "updatePassword");
  }

  async updateAvatar(userId: string, avatar: string | null, now: Date): Promise<void> {
    await this.pool.query("UPDATE users SET avatar = $2, updated_at = $3 WHERE id = $1 AND deleted_at IS NULL", [
      userId,
      avatar,
      now,
    ]);
  }

  async loadProfile(userId: string): Promise<UserProfile | null> {
    const result = await this.pool.query<ProfileRow>(PROFILE_SQL, [userId]);
    const row = result.rows[0];
    if (!row) return null;
    const system = row.role_level === "system";
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      avatar: row.avatar,
      roleCode: row.role_code,
      roleLevel: row.role_level,
      permissions: computeEffectivePermissions({
        level: row.role_level,
        role: row.role_permissions,
        grants: row.grants,
        revokes: row.revokes,
      }),
      allApps: system || row.all_apps,
      appIds: system ? [] : row.app_ids,
      totpEnabled: row.totp_enabled_at !== null,
      twoFactorRequired: row.two_factor_required,
    };
  }
}
