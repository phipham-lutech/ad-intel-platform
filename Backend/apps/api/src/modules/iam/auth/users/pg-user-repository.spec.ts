import { PERMISSION_KEYS } from "@adintel/shared";
import { Pool } from "pg";

import { PgUserRepository } from "./pg-user-repository";
import { createAdminUser, InvalidAdminInputError } from "../cli/admin-provisioner";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../testing/database-test-lock";
import { FAST_SCRYPT } from "../testing/test-app";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgUserRepository integration tests are skipped");

const PREFIX = "iam001-repo-";
const ROLE = "iam001_repo_role";
const T0 = new Date("2026-12-14T08:00:00.000Z");
const minutes = (count: number): Date => new Date(T0.getTime() + count * 60_000);

suite("PgUserRepository and admin provisioning against Postgres", () => {
  let pool: Pool;
  let repo: PgUserRepository;
  let userId: string;
  const teardown: (() => Promise<void>)[] = [];

  async function setSetting(key: string, value: number): Promise<void> {
    await pool.query("UPDATE security_settings SET value = to_jsonb($2::int) WHERE key = $1", [key, value]);
  }

  beforeAll(async () => {
    const dbLock = await acquireDatabaseTestLock(url ?? "");
    teardown.push(() => dbLock.release());
    pool = new Pool({ connectionString: url });
    teardown.push(() => pool.end());
    teardown.push(cleanRows);
    repo = new PgUserRepository(pool);
    const created = await createAdminUser(
      pool,
      { email: `${PREFIX}Admin@lutech.vn`, displayName: "Repo Admin", password: "a long enough password" },
      FAST_SCRYPT,
    );
    if (created.status !== "created") throw new Error("test user already exists, clean the database");
    userId = created.userId;
  }, DATABASE_HOOK_TIMEOUT_MS);

  async function cleanRows(): Promise<void> {
    await pool.query(
      "DELETE FROM user_permission_overrides WHERE user_id IN (SELECT id FROM users WHERE email LIKE $1)",
      [`${PREFIX}%`],
    );
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM roles WHERE code = $1", [ROLE]);
    await setSetting("max_failed_logins", 5);
    await setSetting("lockout_minutes", 15);
  }

  afterAll(async () => {
    const errors: unknown[] = [];
    for (const step of teardown.reverse()) {
      try {
        await step();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, "PgUserRepository suite teardown failed");
  }, DATABASE_HOOK_TIMEOUT_MS);

  beforeEach(async () => {
    await pool.query("UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = $1", [userId]);
    await setSetting("max_failed_logins", 5);
    await setSetting("lockout_minutes", 15);
  });

  it("creates the first admin with a lower-cased email, scrypt hash and the System Admin role", async () => {
    const credentials = await repo.findCredentialsByEmail(`${PREFIX}admin@lutech.vn`);
    expect(credentials).toMatchObject({ id: userId, status: "active", lockedUntil: null, totpEnabled: false });
    expect(credentials?.passwordHash).toMatch(/^scrypt\$1024\$8\$1\$/);
    const profile = await repo.loadProfile(userId);
    expect(profile).toMatchObject({
      roleCode: "system_admin",
      roleLevel: "system",
      allApps: true,
      displayName: "Repo Admin",
      twoFactorRequired: false,
    });
  });

  it("refuses a duplicate email and invalid input", async () => {
    const again = await createAdminUser(
      pool,
      { email: `${PREFIX}ADMIN@lutech.vn`, displayName: "Dup", password: "another long password" },
      FAST_SCRYPT,
    );
    expect(again).toEqual({ status: "exists" });
    await expect(
      createAdminUser(pool, { email: "bad", displayName: "x", password: "long enough password" }),
    ).rejects.toThrow(InvalidAdminInputError);
    await expect(
      createAdminUser(pool, { email: `${PREFIX}b@lutech.vn`, displayName: "x", password: "short" }),
    ).rejects.toMatchObject({ field: "password" });
  });

  async function failAttempt(at: Date): Promise<unknown> {
    expect(await repo.beginPasswordAttempt(userId, at)).toEqual({ locked: false });
    return repo.recordFailedLogin(userId, at);
  }

  it("locks for 15 minutes on the 5th failure using the stored policy", async () => {
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      expect(await failAttempt(T0)).toEqual({ failedCount: attempt, lockedUntil: null });
    }
    expect(await failAttempt(T0)).toEqual({ failedCount: 5, lockedUntil: minutes(15) });
    expect((await repo.findCredentialsById(userId))?.lockedUntil).toEqual(minutes(15));
    expect(await repo.beginPasswordAttempt(userId, minutes(1))).toEqual({ locked: true, lockedUntil: minutes(15) });
  });

  it("restarts the count when the lock has expired", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) await failAttempt(T0);
    expect(await failAttempt(minutes(16))).toEqual({ failedCount: 1, lockedUntil: null });
  });

  it("honours changed security settings", async () => {
    await setSetting("max_failed_logins", 2);
    await setSetting("lockout_minutes", 30);
    await failAttempt(T0);
    expect(await failAttempt(T0)).toEqual({ failedCount: 2, lockedUntil: minutes(30) });
  });

  it("resets the counter on a correct password and records the login time only when signed in", async () => {
    await failAttempt(T0);
    expect(await repo.recordCorrectPassword(userId, minutes(1), false)).toEqual({ locked: false });
    await failAttempt(T0);
    expect(await repo.recordCorrectPassword(userId, minutes(2), true)).toEqual({ locked: false });
    const row = await pool.query<{ failed_login_count: number; locked_until: Date | null; last_login_at: Date }>(
      "SELECT failed_login_count, locked_until, last_login_at FROM users WHERE id = $1",
      [userId],
    );
    expect(row.rows[0]).toEqual({ failed_login_count: 0, locked_until: null, last_login_at: minutes(2) });
  });

  it("admits at most max_failed_logins parallel attempts and locks the rest", async () => {
    const states = await Promise.all(Array.from({ length: 30 }, () => repo.beginPasswordAttempt(userId, T0)));
    expect(states.filter((state) => !state.locked)).toHaveLength(5);
    expect(states.filter((state) => state.locked)).toHaveLength(25);
    expect((await repo.findCredentialsById(userId))?.lockedUntil).toEqual(minutes(15));
  });

  it("keeps a lock set meanwhile when a correct password or password change arrives", async () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) await failAttempt(T0);
    const before = await repo.findCredentialsById(userId);
    expect(await repo.recordCorrectPassword(userId, minutes(1), true)).toEqual({
      locked: true,
      lockedUntil: minutes(15),
    });
    expect(await repo.updatePassword(userId, "scrypt$1024$8$1$c2FsdA==$a2V5", minutes(1))).toEqual({
      locked: true,
      lockedUntil: minutes(15),
    });
    const after = await repo.findCredentialsById(userId);
    expect(after).toEqual(before);
  });

  it("updates the password hash and timestamp", async () => {
    const before = await repo.findCredentialsById(userId);
    expect(await repo.updatePassword(userId, "scrypt$1024$8$1$c2FsdA==$a2V5", minutes(2))).toEqual({ locked: false });
    const after = await repo.findCredentialsById(userId);
    expect(after?.passwordHash).toBe("scrypt$1024$8$1$c2FsdA==$a2V5");
    expect(after?.passwordHash).not.toBe(before?.passwordHash);
    await repo.updatePassword(userId, before?.passwordHash ?? "", minutes(3));
  });

  it("stores the avatar id and clears it", async () => {
    expect((await repo.loadProfile(userId))?.avatar).toBeNull();
    await repo.updateAvatar(userId, "animal-fox", minutes(4));
    expect((await repo.loadProfile(userId))?.avatar).toBe("animal-fox");
    await repo.updateAvatar(userId, null, minutes(5));
    expect((await repo.loadProfile(userId))?.avatar).toBeNull();
  });

  it("computes permissions as role union grants minus revokes", async () => {
    const role = await pool.query<{ id: string }>(
      "INSERT INTO roles (code, name, level) VALUES ($1, 'Repo role', 'branch') RETURNING id",
      [ROLE],
    );
    const roleId = role.rows[0]?.id;
    const before = await pool.query<{ role_id: string }>("SELECT role_id FROM users WHERE id = $1", [userId]);
    await pool.query("UPDATE users SET role_id = $2 WHERE id = $1", [userId, roleId]);
    await pool.query(
      "INSERT INTO role_permissions (role_id, permission) VALUES ($1, 'overview.view'), ($1, 'users.update')",
      [roleId],
    );
    await pool.query(
      "INSERT INTO user_permission_overrides (user_id, permission, effect)" +
        " VALUES ($1, 'formulas.manage', 'grant'), ($1, 'users.update', 'revoke')",
      [userId],
    );
    expect(await repo.loadProfile(userId)).toMatchObject({
      roleLevel: "branch",
      permissions: ["overview.view", "formulas.manage"],
    });
    await pool.query("UPDATE users SET role_id = $2 WHERE id = $1", [userId, before.rows[0]?.role_id]);
  });

  it("gives a System Admin every permission and every App, whatever the overrides say", async () => {
    await pool.query("UPDATE users SET all_apps = false WHERE id = $1", [userId]);
    const profile = await repo.loadProfile(userId);
    expect(profile).toMatchObject({ roleLevel: "system", allApps: true });
    expect(profile?.permissions).toEqual([...PERMISSION_KEYS]);
  });

  it("does not find a deleted user by email or id", async () => {
    await pool.query("UPDATE users SET status = 'disabled', deleted_at = now() WHERE id = $1", [userId]);
    expect(await repo.findCredentialsById(userId)).toBeNull();
    expect(await repo.loadProfile(userId)).toBeNull();
    await pool.query("UPDATE users SET status = 'active', deleted_at = NULL WHERE id = $1", [userId]);
  });

  it("reads the system-wide 2FA flag and hides disabled users", async () => {
    await pool.query("UPDATE security_settings SET value = 'true'::jsonb WHERE key = 'require_2fa_all'");
    expect((await repo.loadProfile(userId))?.twoFactorRequired).toBe(true);
    await pool.query("UPDATE security_settings SET value = 'false'::jsonb WHERE key = 'require_2fa_all'");
    await pool.query("UPDATE users SET status = 'disabled' WHERE id = $1", [userId]);
    expect(await repo.loadProfile(userId)).toBeNull();
    expect((await repo.findCredentialsById(userId))?.status).toBe("disabled");
    await pool.query("UPDATE users SET status = 'active' WHERE id = $1", [userId]);
  });
});
