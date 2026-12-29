import type { AccessRecord, AccessRepository } from "./access.repository";
import type { RoleLevel } from "@adintel/shared";
import type { Pool } from "pg";

interface AccessRow {
  level: RoleLevel;
  all_apps: boolean;
  role_permissions: string[];
  grants: string[];
  revokes: string[];
  app_ids: string[];
}

const ACCESS_SQL = `
SELECT
  r.level,
  u.all_apps,
  ARRAY(SELECT permission FROM role_permissions WHERE role_id = u.role_id) AS role_permissions,
  ARRAY(SELECT permission FROM user_permission_overrides WHERE user_id = u.id AND effect = 'grant') AS grants,
  ARRAY(SELECT permission FROM user_permission_overrides WHERE user_id = u.id AND effect = 'revoke') AS revokes,
  ARRAY(SELECT app_id::text FROM user_app_scope WHERE user_id = u.id) AS app_ids
FROM users u
JOIN roles r ON r.id = u.role_id
WHERE u.id = $1 AND u.status = 'active'`;

export class PgAccessRepository implements AccessRepository {
  constructor(private readonly pool: Pool) {}

  async loadAccessRecord(userId: string): Promise<AccessRecord | null> {
    const result = await this.pool.query<AccessRow>(ACCESS_SQL, [userId]);
    const row = result.rows[0];
    if (!row) return null;
    return {
      level: row.level,
      rolePermissions: row.role_permissions,
      grants: row.grants,
      revokes: row.revokes,
      allApps: row.all_apps,
      appIds: row.app_ids,
    };
  }
}
