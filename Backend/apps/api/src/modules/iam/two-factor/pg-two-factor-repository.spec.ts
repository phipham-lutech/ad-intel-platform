import { Pool } from "pg";

import { PgTwoFactorRepository } from "./pg-two-factor-repository";
import { createAdminUser } from "../auth/cli/admin-provisioner";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../auth/testing/database-test-lock";
import { FAST_SCRYPT } from "../auth/testing/test-app";

import type { DatabaseTestLock } from "../auth/testing/database-test-lock";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgTwoFactorRepository integration tests are skipped");

const EMAIL = "iam002-repo@lutech.vn";
const NOW = new Date("2026-12-14T08:00:00.000Z");

suite("PgTwoFactorRepository against Postgres", () => {
  let pool: Pool;
  let repo: PgTwoFactorRepository;
  let userId: string;
  let dbLock: DatabaseTestLock;

  async function setRequireAll(value: boolean): Promise<void> {
    await pool.query("UPDATE security_settings SET value = to_jsonb($1::boolean) WHERE key = 'require_2fa_all'", [
      value,
    ]);
  }

  beforeAll(async () => {
    dbLock = await acquireDatabaseTestLock(url ?? "");
    pool = new Pool({ connectionString: url });
    repo = new PgTwoFactorRepository(pool);
    const created = await createAdminUser(
      pool,
      { email: EMAIL, displayName: "Two Factor", password: "a long enough password" },
      FAST_SCRYPT,
    );
    if (created.status !== "created") throw new Error("test user already exists, clean the database");
    userId = created.userId;
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await setRequireAll(false);
    await pool.query("UPDATE roles SET require_2fa = false WHERE code = 'system_admin'");
    await pool.query("DELETE FROM users WHERE email = $1", [EMAIL]);
    await pool.end();
    await dbLock.release();
  });

  beforeEach(async () => {
    await pool.query(
      "UPDATE users SET totp_secret_enc = NULL, totp_enabled_at = NULL, recovery_codes_hash = NULL WHERE id = $1",
      [userId],
    );
    await setRequireAll(false);
    await pool.query("UPDATE roles SET require_2fa = false WHERE code = 'system_admin'");
  });

  it("reports whether 2FA is enabled and whether the role or the system requires it", async () => {
    expect(await repo.getStatus(userId)).toEqual({ enabled: false, required: false });
    await setRequireAll(true);
    expect(await repo.getStatus(userId)).toEqual({ enabled: false, required: true });
    await setRequireAll(false);
    await pool.query("UPDATE roles SET require_2fa = true WHERE code = 'system_admin'");
    expect(await repo.getStatus(userId)).toEqual({ enabled: false, required: true });
    expect(await repo.getStatus("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("walks through pending secret, enable, recovery code use and disable", async () => {
    expect(await repo.savePendingSecret(userId, "sealed-1", NOW)).toBe(true);
    expect(await repo.getState(userId)).toMatchObject({ enabled: false, secretEnc: "sealed-1", recoveryHashes: [] });
    expect(await repo.enable(userId, "other", ["a"], NOW)).toBe(false);
    expect(await repo.enable(userId, "sealed-1", ["h1", "h2", "h3"], NOW)).toBe(true);
    expect(await repo.enable(userId, "sealed-1", ["x"], NOW)).toBe(false);
    expect(await repo.savePendingSecret(userId, "sealed-2", NOW)).toBe(false);
    expect(await repo.getState(userId)).toMatchObject({
      enabled: true,
      secretEnc: "sealed-1",
      recoveryHashes: ["h1", "h2", "h3"],
    });

    expect(await repo.consumeRecoveryCode(userId, "h2")).toBe(true);
    expect(await repo.consumeRecoveryCode(userId, "h2")).toBe(false);
    expect(await repo.consumeRecoveryCode(userId, "nope")).toBe(false);
    expect((await repo.getState(userId))?.recoveryHashes).toEqual(["h1", "h3"]);

    expect(await repo.disable(userId, NOW)).toBe(true);
    expect(await repo.disable(userId, NOW)).toBe(false);
    expect(await repo.getState(userId)).toMatchObject({ enabled: false, secretEnc: null, recoveryHashes: [] });
  });

  it("consumes a recovery code once when many requests race", async () => {
    await repo.savePendingSecret(userId, "sealed-1", NOW);
    await repo.enable(userId, "sealed-1", ["h1", "h2"], NOW);
    const results = await Promise.all(Array.from({ length: 20 }, () => repo.consumeRecoveryCode(userId, "h1")));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await repo.getState(userId))?.recoveryHashes).toEqual(["h2"]);
  });

  it("consumes the last recovery code and leaves an empty list", async () => {
    await repo.savePendingSecret(userId, "sealed-1", NOW);
    await repo.enable(userId, "sealed-1", ["only"], NOW);
    expect(await repo.consumeRecoveryCode(userId, "only")).toBe(true);
    expect((await repo.getState(userId))?.recoveryHashes).toEqual([]);
  });
});
