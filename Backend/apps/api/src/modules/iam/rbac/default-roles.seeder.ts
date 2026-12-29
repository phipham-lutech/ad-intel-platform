import { DEFAULT_ROLES } from "@adintel/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";

import { PG_POOL } from "../auth/auth.module";

import type { Queryable } from "./scoped-query";
import type { OnModuleInit } from "@nestjs/common";
import type { Pool } from "pg";

export const DEFAULT_ROLES_MARKER = "default_roles_seeded";

const SEED_LOCK_KEY = 4_100_300_003;

// Runs inside the caller's transaction. Creates a default role that is missing and gives it its default permissions
// only while it holds none, then records the marker so a later API start never touches roles again: whatever an
// admin changes in Roles afterwards stays changed. Returns false when the marker was already set.
export async function seedDefaultRoles(db: Queryable): Promise<boolean> {
  const marker = await db.query("SELECT 1 FROM security_settings WHERE key = $1", [DEFAULT_ROLES_MARKER]);
  if (marker.rows.length > 0) return false;
  for (const role of DEFAULT_ROLES) {
    await db.query(
      `INSERT INTO roles (code, name, description, is_system, level) VALUES ($1, $2, $3, true, $4)
       ON CONFLICT (code) DO NOTHING`,
      [role.code, role.name, role.description, role.level],
    );
    await db.query(
      `INSERT INTO role_permissions (role_id, permission)
       SELECT r.id, p.permission FROM roles r CROSS JOIN unnest($2::text[]) AS p (permission)
       WHERE r.code = $1 AND NOT EXISTS (SELECT 1 FROM role_permissions rp WHERE rp.role_id = r.id)`,
      [role.code, [...role.permissions]],
    );
  }
  await db.query("INSERT INTO security_settings (key, value) VALUES ($1, 'true'::jsonb) ON CONFLICT (key) DO NOTHING", [
    DEFAULT_ROLES_MARKER,
  ]);
  return true;
}

export async function ensureDefaultRoles(pool: Pool): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [SEED_LOCK_KEY]);
    const seeded = await seedDefaultRoles(client);
    await client.query("COMMIT");
    return seeded;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// The provisioning CLI creates only System Admin, for the first User. This adds the other default Roles and their
// permissions the first time the API starts.
@Injectable()
export class DefaultRolesSeeder implements OnModuleInit {
  private readonly logger = new Logger(DefaultRolesSeeder.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onModuleInit(): Promise<void> {
    if (await ensureDefaultRoles(this.pool))
      this.logger.log(`seeded the default roles ${DEFAULT_ROLES.map((role) => role.name).join(", ")}`);
  }
}
