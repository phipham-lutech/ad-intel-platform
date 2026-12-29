import { ROLE_LEVELS } from "@adintel/shared";

import type {
  AdminRepository,
  Conflict,
  LastSystemAdmin,
  NewRole,
  NewUser,
  PermissionOverrides,
  RoleInUse,
  RolePatch,
  RoleRecord,
  SecuritySettingsRecord,
  UserListFilter,
  UserPatch,
  UserReach,
  UserRecord,
  UserStatus,
} from "./admin.types";
import type { RoleLevel } from "@adintel/shared";
import type { Pool, PoolClient, QueryResultRow } from "pg";

const USER_SELECT = `
  SELECT u.id::text AS id, u.email, u.display_name, u.status, u.locked_until,
         u.role_id::text AS role_id, r.level,
         ARRAY(SELECT rp.permission FROM role_permissions rp WHERE rp.role_id = u.role_id ORDER BY rp.permission)
           AS role_permissions,
         u.totp_enabled_at IS NOT NULL AS two_factor_enabled, u.all_apps,
         ARRAY(SELECT s.app_id::text FROM user_app_scope s WHERE s.user_id = u.id ORDER BY s.app_id) AS app_ids,
         u.last_login_at,
         ARRAY(
           SELECT json_build_object('id', t.id, 'name', t.name) FROM teams t
           WHERE t.id IN (
             SELECT l.team_id FROM team_leaders l WHERE l.user_id = u.id
             UNION SELECT m.team_id FROM team_members m WHERE m.user_id = u.id
           )
           ORDER BY lower(t.name)
         ) AS teams
  FROM users u
  LEFT JOIN roles r ON r.id = u.role_id`;

const LED_BY = `EXISTS (
  SELECT 1 FROM team_members m JOIN team_leaders l ON l.team_id = m.team_id
  WHERE m.user_id = u.id AND l.user_id = `;

const ROLE_SELECT = `
  SELECT r.id::text AS id, r.code, r.name, r.require_2fa, r.is_system, r.level,
         ARRAY(SELECT rp.permission FROM role_permissions rp WHERE rp.role_id = r.id ORDER BY rp.permission)
           AS permissions,
         (SELECT count(*)::int FROM users u WHERE u.role_id = r.id) AS user_count
  FROM roles r`;

const SETTING_KEYS = {
  require2faAll: "require_2fa_all",
  sessionIdleMinutes: "session_idle_minutes",
  lockoutAttempts: "max_failed_logins",
  lockoutMinutes: "lockout_minutes",
} as const;

const SETTING_DEFAULTS: SecuritySettingsRecord = {
  require2faAll: false,
  sessionIdleMinutes: 720,
  lockoutAttempts: 5,
  lockoutMinutes: 15,
};

interface UserRow extends QueryResultRow {
  id: string;
  email: string;
  display_name: string;
  status: UserStatus;
  locked_until: Date | null;
  role_id: string;
  level: RoleLevel;
  role_permissions: string[];
  two_factor_enabled: boolean;
  all_apps: boolean;
  app_ids: string[];
  last_login_at: Date | null;
  teams: { id: string; name: string }[];
}

interface RoleRow extends QueryResultRow {
  id: string;
  code: string;
  name: string;
  require_2fa: boolean;
  is_system: boolean;
  level: RoleLevel;
  permissions: string[];
  user_count: number;
}

function toUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    status: row.status,
    lockedUntil: row.locked_until,
    roleId: row.role_id,
    level: row.level,
    rolePermissions: row.role_permissions,
    twoFactorEnabled: row.two_factor_enabled,
    allApps: row.all_apps,
    appIds: row.app_ids,
    lastLoginAt: row.last_login_at,
    teams: row.teams,
  };
}

function toRole(row: RoleRow): RoleRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    require2fa: row.require_2fa,
    isSystem: row.is_system,
    level: row.level,
    permissions: row.permissions,
    userCount: row.user_count,
  };
}

function likePattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

export class PgAdminRepository implements AdminRepository {
  constructor(private readonly pool: Pool) {}

  async listUsers(filter: UserListFilter): Promise<UserRecord[]> {
    const result = await this.pool.query<UserRow>(
      `${USER_SELECT}
       WHERE u.deleted_at IS NULL
         AND ($1::text IS NULL OR u.email ILIKE $1 OR u.display_name ILIKE $1)
         AND ($2::text IS NULL OR u.email COLLATE "C" > $2::text COLLATE "C")
         AND ($4::uuid IS NULL OR ${LED_BY}$4::uuid))
       ORDER BY u.email COLLATE "C"
       LIMIT $3`,
      [
        filter.search === undefined ? null : likePattern(filter.search),
        filter.afterEmail ?? null,
        filter.limit,
        filter.ledBy ?? null,
      ],
    );
    return result.rows.map(toUser);
  }

  async findUser(userId: string, reach: UserReach = {}): Promise<UserRecord | null> {
    return this.selectUser(this.pool, userId, reach);
  }

  async createUser(user: NewUser, actorId: string): Promise<UserRecord | Conflict> {
    return this.inTransaction(async (client) => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO users (email, display_name, password_hash, role_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) WHERE deleted_at IS NULL DO NOTHING RETURNING id::text AS id`,
        [user.email, user.displayName, user.passwordHash, user.roleId],
      );
      const id = inserted.rows[0]?.id;
      if (id === undefined) return "conflict";
      await this.writeOverrides(client, id, user.overrides, actorId);
      const created = await this.selectUser(client, id);
      if (created === null) throw new Error("created user is not readable");
      return created;
    });
  }

  async updateUser(userId: string, patch: UserPatch): Promise<UserRecord | LastSystemAdmin | null> {
    return this.inTransaction(async (client) => {
      const mayLeave = patch.roleId !== undefined || patch.status === "disabled";
      if (mayLeave && (await this.isLastSystemAdmin(client, userId, patch))) return "last_system_admin";
      // Activating a user also clears a temporary login lock: that is how an admin unlocks an account.
      const result = await client.query<{ id: string }>(
        `UPDATE users SET
           display_name = COALESCE($2::text, display_name),
           status = COALESCE($3::text, status),
           role_id = COALESCE($4::uuid, role_id),
           failed_login_count = CASE WHEN $3::text = 'active' THEN 0 ELSE failed_login_count END,
           locked_until = CASE WHEN $3::text = 'active' THEN NULL ELSE locked_until END,
           updated_at = now()
         WHERE id = $1::uuid AND deleted_at IS NULL
         RETURNING id::text AS id`,
        [userId, patch.displayName ?? null, patch.status ?? null, patch.roleId ?? null],
      );
      if (result.rows.length === 0) return null;
      if (patch.roleId !== undefined) await this.leaveUnfitTeams(client, userId);
      return this.selectUser(client, userId);
    });
  }

  async deleteUser(userId: string, actorId: string): Promise<"deleted" | LastSystemAdmin | null> {
    return this.inTransaction(async (client) => {
      if (await this.isLastSystemAdmin(client, userId, {})) return "last_system_admin";
      const result = await client.query(
        `UPDATE users SET
           deleted_at = now(), deleted_by = $2::uuid, status = 'disabled', role_id = NULL,
           all_apps = false, password_hash = '!', totp_secret_enc = NULL, totp_enabled_at = NULL,
           recovery_codes_hash = NULL, failed_login_count = 0, locked_until = NULL, updated_at = now()
         WHERE id = $1::uuid AND deleted_at IS NULL
         RETURNING id`,
        [userId, actorId],
      );
      if (result.rows.length === 0) return null;
      await client.query("DELETE FROM user_permission_overrides WHERE user_id = $1::uuid", [userId]);
      await client.query("DELETE FROM user_app_scope WHERE user_id = $1::uuid", [userId]);
      await this.leaveUnfitTeams(client, userId);
      return "deleted";
    });
  }

  async listRoles(): Promise<RoleRecord[]> {
    const result = await this.pool.query<RoleRow>(
      `${ROLE_SELECT}
       ORDER BY r.is_system DESC, array_position($1::text[], r.level), r.created_at, r.code`,
      [ROLE_LEVELS],
    );
    return result.rows.map(toRole);
  }

  async findRole(roleId: string): Promise<RoleRecord | null> {
    return this.selectRole(this.pool, roleId);
  }

  async createRole(role: NewRole): Promise<RoleRecord | Conflict> {
    return this.inTransaction(async (client) => {
      if (await this.roleNameInUse(client, role.name, null)) return "conflict";
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO roles (code, name, require_2fa, level) VALUES ($1, $2, $3, $4)
         ON CONFLICT (code) DO NOTHING RETURNING id::text AS id`,
        [role.code, role.name, role.require2fa, role.level],
      );
      const id = inserted.rows[0]?.id;
      if (id === undefined) return "conflict";
      await this.replaceRolePermissions(client, id, role.permissions);
      const created = await this.selectRole(client, id);
      if (created === null) throw new Error("created role is not readable");
      return created;
    });
  }

  async updateRole(roleId: string, patch: RolePatch): Promise<RoleRecord | Conflict | RoleInUse | null> {
    return this.inTransaction(async (client) => {
      const existing = await client.query<{ level: RoleLevel }>(
        "SELECT level FROM roles WHERE id = $1::uuid FOR UPDATE",
        [roleId],
      );
      const level = existing.rows[0]?.level;
      if (level === undefined) return null;
      if (patch.level !== level) {
        const inUseBy = await this.countHolders(client, roleId);
        if (inUseBy > 0) return { inUseBy };
      }
      if (await this.roleNameInUse(client, patch.name, roleId)) return "conflict";
      await client.query("UPDATE roles SET name = $2, require_2fa = $3, level = $4 WHERE id = $1::uuid", [
        roleId,
        patch.name,
        patch.require2fa,
        patch.level,
      ]);
      await this.replaceRolePermissions(client, roleId, patch.permissions);
      return this.selectRole(client, roleId);
    });
  }

  async deleteRole(roleId: string): Promise<"deleted" | RoleInUse | null> {
    return this.inTransaction(async (client) => {
      // The row lock holds back a User being given this Role until the count below has been acted on.
      const existing = await client.query("SELECT 1 FROM roles WHERE id = $1::uuid FOR UPDATE", [roleId]);
      if (existing.rows.length === 0) return null;
      const inUseBy = await this.countHolders(client, roleId);
      if (inUseBy > 0) return { inUseBy };
      await client.query("DELETE FROM roles WHERE id = $1::uuid", [roleId]);
      return "deleted";
    });
  }

  async loadOverrides(userId: string): Promise<PermissionOverrides> {
    const result = await this.pool.query<{ permission: string; effect: "grant" | "revoke" }>(
      "SELECT permission, effect FROM user_permission_overrides WHERE user_id = $1::uuid ORDER BY permission",
      [userId],
    );
    return {
      grant: result.rows.filter((row) => row.effect === "grant").map((row) => row.permission),
      revoke: result.rows.filter((row) => row.effect === "revoke").map((row) => row.permission),
    };
  }

  async replaceOverrides(userId: string, overrides: PermissionOverrides, actorId: string): Promise<void> {
    await this.inTransaction(async (client) => {
      await client.query("DELETE FROM user_permission_overrides WHERE user_id = $1::uuid", [userId]);
      await this.writeOverrides(client, userId, overrides, actorId);
    });
  }

  async unknownApps(appIds: string[]): Promise<string[]> {
    if (appIds.length === 0) return [];
    const result = await this.pool.query<{ id: string }>(
      `SELECT x.id::text AS id FROM unnest($1::uuid[]) AS x (id)
       WHERE NOT EXISTS (SELECT 1 FROM apps a WHERE a.id = x.id)`,
      [appIds],
    );
    return result.rows.map((row) => row.id);
  }

  async replaceAppScope(userId: string, allApps: boolean, appIds: string[]): Promise<void> {
    await this.inTransaction(async (client) => {
      await client.query("UPDATE users SET all_apps = $2, updated_at = now() WHERE id = $1::uuid", [userId, allApps]);
      await client.query("DELETE FROM user_app_scope WHERE user_id = $1::uuid", [userId]);
      await client.query(
        "INSERT INTO user_app_scope (user_id, app_id) SELECT $1::uuid, a.id FROM unnest($2::uuid[]) AS a (id)",
        [userId, allApps ? [] : appIds],
      );
    });
  }

  async readSecuritySettings(): Promise<SecuritySettingsRecord> {
    const result = await this.pool.query<{ key: string; value: unknown }>(
      "SELECT key, value FROM security_settings WHERE key = ANY($1::text[])",
      [Object.values(SETTING_KEYS)],
    );
    const stored = new Map(result.rows.map((row) => [row.key, row.value]));
    const number = (key: string, fallback: number): number => {
      const value = stored.get(key);
      return typeof value === "number" ? value : fallback;
    };
    return {
      require2faAll: stored.get(SETTING_KEYS.require2faAll) === true,
      sessionIdleMinutes: number(SETTING_KEYS.sessionIdleMinutes, SETTING_DEFAULTS.sessionIdleMinutes),
      lockoutAttempts: number(SETTING_KEYS.lockoutAttempts, SETTING_DEFAULTS.lockoutAttempts),
      lockoutMinutes: number(SETTING_KEYS.lockoutMinutes, SETTING_DEFAULTS.lockoutMinutes),
    };
  }

  async writeSecuritySettings(settings: SecuritySettingsRecord, actorId: string): Promise<void> {
    const values: [string, unknown][] = [
      [SETTING_KEYS.require2faAll, settings.require2faAll],
      [SETTING_KEYS.sessionIdleMinutes, settings.sessionIdleMinutes],
      [SETTING_KEYS.lockoutAttempts, settings.lockoutAttempts],
      [SETTING_KEYS.lockoutMinutes, settings.lockoutMinutes],
    ];
    await this.inTransaction(async (client) => {
      for (const [key, value] of values) {
        await client.query(
          `INSERT INTO security_settings (key, value, updated_by, updated_at)
           VALUES ($1, $2::jsonb, $3::uuid, now())
           ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [key, JSON.stringify(value), actorId],
        );
      }
    });
  }

  private async selectUser(db: Pool | PoolClient, userId: string, reach: UserReach = {}): Promise<UserRecord | null> {
    const result = await db.query<UserRow>(
      `${USER_SELECT}
       WHERE u.id = $1::uuid AND u.deleted_at IS NULL AND ($2::uuid IS NULL OR ${LED_BY}$2::uuid))`,
      [userId, reach.ledBy ?? null],
    );
    const row = result.rows[0];
    return row === undefined ? null : toUser(row);
  }

  private async selectRole(db: Pool | PoolClient, roleId: string): Promise<RoleRecord | null> {
    const result = await db.query<RoleRow>(`${ROLE_SELECT} WHERE r.id = $1::uuid`, [roleId]);
    const row = result.rows[0];
    return row === undefined ? null : toRole(row);
  }

  // Locks every active System Admin in one order, so two of them removing each other cannot both succeed. Moving
  // to another Role of the same level keeps the User a System Admin.
  private async isLastSystemAdmin(client: PoolClient, userId: string, patch: UserPatch): Promise<boolean> {
    const result = await client.query<{ id: string }>(
      `SELECT u.id::text AS id FROM users u JOIN roles r ON r.id = u.role_id
       WHERE r.level = 'system' AND u.status = 'active' ORDER BY u.id FOR UPDATE OF u`,
    );
    if (result.rows.length !== 1 || result.rows[0]?.id !== userId) return false;
    if (patch.roleId === undefined || patch.status === "disabled") return true;
    return (await this.selectRole(client, patch.roleId))?.level !== "system";
  }

  private async leaveUnfitTeams(client: PoolClient, userId: string): Promise<void> {
    for (const [table, level] of [
      ["team_leaders", "leader"],
      ["team_members", "member"],
    ] as const) {
      await client.query(
        `DELETE FROM ${table} WHERE user_id = $1::uuid AND NOT EXISTS (
           SELECT 1 FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1::uuid AND r.level = $2
         )`,
        [userId, level],
      );
    }
  }

  private async countHolders(client: PoolClient, roleId: string): Promise<number> {
    const holders = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM users WHERE role_id = $1::uuid",
      [roleId],
    );
    return holders.rows[0]?.count ?? 0;
  }

  private async writeOverrides(
    client: PoolClient,
    userId: string,
    overrides: PermissionOverrides,
    actorId: string,
  ): Promise<void> {
    for (const [effect, permissions] of [
      ["grant", overrides.grant],
      ["revoke", overrides.revoke],
    ] as const) {
      await client.query(
        `INSERT INTO user_permission_overrides (user_id, permission, effect, created_by)
         SELECT $1::uuid, p.permission, $3, $4::uuid FROM unnest($2::text[]) AS p (permission)`,
        [userId, permissions, effect, actorId],
      );
    }
  }

  private async roleNameInUse(client: PoolClient, name: string, exceptRoleId: string | null): Promise<boolean> {
    const result = await client.query(
      "SELECT 1 FROM roles WHERE lower(name) = lower($1) AND ($2::uuid IS NULL OR id <> $2::uuid)",
      [name, exceptRoleId],
    );
    return result.rows.length > 0;
  }

  private async replaceRolePermissions(client: PoolClient, roleId: string, permissions: string[]): Promise<void> {
    await client.query("DELETE FROM role_permissions WHERE role_id = $1::uuid", [roleId]);
    await client.query(
      `INSERT INTO role_permissions (role_id, permission)
       SELECT $1::uuid, p.permission FROM unnest($2::text[]) AS p (permission)`,
      [roleId, permissions],
    );
  }

  private async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
