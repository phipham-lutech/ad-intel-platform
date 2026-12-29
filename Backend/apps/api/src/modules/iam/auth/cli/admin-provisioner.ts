import { z } from "zod";

import { hashPassword } from "../password";

import type { ScryptParams } from "../password";
import type { Pool } from "pg";

export const MIN_ADMIN_PASSWORD_LENGTH = 12;

const inputSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  displayName: z.string().trim().min(1).max(200),
  password: z.string().min(MIN_ADMIN_PASSWORD_LENGTH).max(1024),
});

export type CreateAdminInput = z.input<typeof inputSchema>;

export type CreateAdminResult = { status: "created"; userId: string } | { status: "exists" };

export class InvalidAdminInputError extends Error {
  constructor(readonly field: string) {
    super(`invalid ${field}`);
  }
}

export async function createAdminUser(
  pool: Pool,
  rawInput: CreateAdminInput,
  scryptParams?: ScryptParams,
): Promise<CreateAdminResult> {
  const parsed = inputSchema.safeParse(rawInput);
  if (!parsed.success) throw new InvalidAdminInputError(parsed.error.issues[0]?.path.join(".") ?? "input");
  const input = parsed.data;
  const passwordHash = await hashPassword(input.password, scryptParams);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO roles (code, name, description, is_system, level)
       VALUES ('system_admin', 'System Admin', 'Manages and sees everything', true, 'system')
       ON CONFLICT (code) DO NOTHING`,
    );
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO users (email, display_name, password_hash, role_id, all_apps, password_changed_at)
       SELECT $1, $2, $3, id, true, now() FROM roles WHERE code = 'system_admin'
       ON CONFLICT (email) WHERE deleted_at IS NULL DO NOTHING RETURNING id`,
      [input.email, input.displayName, passwordHash],
    );
    await client.query("COMMIT");
    const row = inserted.rows[0];
    return row ? { status: "created", userId: row.id } : { status: "exists" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
