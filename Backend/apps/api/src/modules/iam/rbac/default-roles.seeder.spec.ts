import { DEFAULT_ROLES } from "@adintel/shared";
import { Pool } from "pg";

import { DEFAULT_ROLES_MARKER, ensureDefaultRoles, seedDefaultRoles } from "./default-roles.seeder";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../auth/testing/database-test-lock";

import type { DatabaseTestLock } from "../auth/testing/database-test-lock";
import type { PoolClient } from "pg";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: default role seeding tests are skipped");

const CODES = DEFAULT_ROLES.map((role) => role.code);

suite("seedDefaultRoles against Postgres (every test rolls back)", () => {
  let pool: Pool;
  let dbLock: DatabaseTestLock;
  let client: PoolClient;

  async function permissionsOf(code: string): Promise<string[]> {
    const result = await client.query<{ permission: string }>(
      "SELECT permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.code = $1",
      [code],
    );
    return result.rows.map((row) => row.permission).sort();
  }

  beforeAll(async () => {
    dbLock = await acquireDatabaseTestLock(url ?? "");
    pool = new Pool({ connectionString: url });
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await pool.end();
    await dbLock.release();
  });

  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
    await client.query("DELETE FROM security_settings WHERE key = $1", [DEFAULT_ROLES_MARKER]);
    await client.query("DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE code = ANY($1))", [
      CODES,
    ]);
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
  });

  it("gives viewer, operator and admin the permissions defined in code", async () => {
    expect(await seedDefaultRoles(client)).toBe(true);
    for (const role of DEFAULT_ROLES) expect(await permissionsOf(role.code)).toEqual([...role.permissions].sort());
    const roles = await client.query<{ code: string; is_system: boolean }>(
      "SELECT code, is_system FROM roles WHERE code = ANY($1) ORDER BY code",
      [CODES],
    );
    expect(roles.rows).toEqual([
      { code: "admin", is_system: true },
      { code: "operator", is_system: true },
      { code: "viewer", is_system: true },
    ]);
  });

  it("fills an admin role that the provisioning CLI created empty", async () => {
    await client.query(
      "INSERT INTO roles (code, name, is_system) VALUES ('admin', 'Admin', true) ON CONFLICT (code) DO NOTHING",
    );
    expect(await permissionsOf("admin")).toEqual([]);
    await seedDefaultRoles(client);
    expect(await permissionsOf("admin")).toHaveLength(23);
  });

  it("does not touch a role that already has permissions", async () => {
    await client.query("INSERT INTO roles (code, name) VALUES ('viewer', 'Viewer') ON CONFLICT (code) DO NOTHING");
    await client.query(
      "INSERT INTO role_permissions (role_id, permission) SELECT id, 'audit.view' FROM roles WHERE code = 'viewer'",
    );
    await seedDefaultRoles(client);
    expect(await permissionsOf("viewer")).toEqual(["audit.view"]);
  });

  it("runs once: after the marker is set a later start changes nothing", async () => {
    expect(await seedDefaultRoles(client)).toBe(true);
    await client.query("DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE code = 'operator')");
    expect(await seedDefaultRoles(client)).toBe(false);
    expect(await permissionsOf("operator")).toEqual([]);
  });

  it("ensureDefaultRoles seeds inside one transaction and reports whether it did", async () => {
    // The outer test transaction stays open, so the seeder's own BEGIN, COMMIT and ROLLBACK become savepoints.
    const query = (text: string, values?: unknown[]): Promise<unknown> => {
      if (text === "BEGIN") return client.query("SAVEPOINT seeder");
      if (text === "COMMIT") return client.query("RELEASE SAVEPOINT seeder");
      if (text === "ROLLBACK") return client.query("ROLLBACK TO SAVEPOINT seeder");
      return client.query(text, values);
    };
    const nested = { connect: () => Promise.resolve({ query, release: () => undefined }) } as unknown as Pool;
    expect(await ensureDefaultRoles(nested)).toBe(true);
    expect(await permissionsOf("viewer")).toHaveLength(4);
    expect(await ensureDefaultRoles(nested)).toBe(false);
  });
});
