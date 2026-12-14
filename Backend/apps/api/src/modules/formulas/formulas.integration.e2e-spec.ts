import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { FormulaService } from "./formulas.service";
import { PgFormulaRepository } from "./pg-formula-repository";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../iam/auth/testing/database-test-lock";
import { AppScope } from "../iam/rbac/app-scope";

import type { DatabaseTestLock } from "../iam/auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

if (!databaseUrl) console.warn("TEST_DATABASE_URL not set: formula versions integration skipped");

const TAG = "api002-fv-";
const WEIGHTS = { rev: "0.35", acq: "0.20", conv: "0.15", ret: "0.10", stab: "0.10", trust: "0.10" };
const THRESHOLDS = {
  winner_min_days_android: 7,
  winner_min_days_ios: 10,
  winner_min_spend_usd: "2500.50",
  winner_min_installs: 400,
  min_coverage: "90",
  min_data_trust: "82",
  min_good_time_ratio: "68",
  good_score: "70",
};

suite("formula versions against real Postgres", () => {
  let pool: Pool;
  let lock: DatabaseTestLock;
  let userId: string;
  let appId: string;
  const audit = (): void => undefined;
  const service = (): FormulaService => new FormulaService(new PgFormulaRepository(pool));
  const draft = (): Promise<{ id: string }> =>
    service().createDraft(
      { app_id: appId, os: "android", weights: WEIGHTS, thresholds: THRESHOLDS },
      userId,
      AppScope.all(),
      audit,
    );

  // The guard trigger refuses to delete an active or retired version, so cleanup runs as a replica session, which
  // skips triggers for this transaction only.
  async function cleanup(): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = replica");
      await client.query("DELETE FROM formula_versions WHERE app_id IN (SELECT id FROM apps WHERE bundle_id LIKE $1)", [
        `${TAG}%`,
      ]);
      await client.query("DELETE FROM apps WHERE bundle_id LIKE $1", [`${TAG}%`]);
      await client.query("DELETE FROM users WHERE email LIKE $1", [`${TAG}%`]);
      await client.query("DELETE FROM roles WHERE code = $1", ["api002_fv_role"]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async function statuses(): Promise<string[]> {
    const result = await pool.query<{ status: string }>(
      "SELECT status FROM formula_versions WHERE app_id = $1 ORDER BY created_at, id",
      [appId],
    );
    return result.rows.map((row) => row.status);
  }

  beforeEach(async () => {
    await cleanup();
    const role = await pool.query<{ id: string }>(
      "INSERT INTO roles (code, name) VALUES ('api002_fv_role', 'Formula test') RETURNING id",
    );
    const user = await pool.query<{ id: string }>(
      "INSERT INTO users (email, display_name, password_hash, role_id) VALUES ($1, 'Tester', 'x', $2) RETURNING id",
      [`${TAG}${randomUUID()}@lutech.vn`, role.rows[0]?.id],
    );
    userId = user.rows[0]?.id ?? "";
    const app = await pool.query<{ id: string }>(
      "INSERT INTO apps (bundle_id, os, name, monetization) VALUES ($1, 'android', $2, 'iaa') RETURNING id",
      [`${TAG}${randomUUID()}`, `${TAG}app`],
    );
    appId = app.rows[0]?.id ?? "";
  });

  beforeAll(async () => {
    lock = await acquireDatabaseTestLock(databaseUrl ?? "");
    pool = new Pool({ connectionString: databaseUrl });
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await cleanup();
    await pool.end();
    await lock.release();
  });

  it("stores weights as jsonb numbers and reads every value back with the text it was written with", async () => {
    const created = await draft();

    const stored = await pool.query<{ weights: Record<string, number>; thresholds: Record<string, number> }>(
      "SELECT weights, thresholds FROM formula_versions WHERE id = $1",
      [created.id],
    );
    expect(stored.rows[0]?.weights.acq).toBe(0.2);
    expect(stored.rows[0]?.thresholds.winner_min_spend_usd).toBe(2500.5);
    const listed = await service().list(AppScope.all());
    const view = listed.items.find((item) => item.id === created.id);
    expect(view).toMatchObject({
      app_id: appId,
      os: "android",
      status: "draft",
      created_by: userId,
      activated_at: null,
      weights: WEIGHTS,
      thresholds: THRESHOLDS,
    });
  });

  it("activates a draft, retires the previous active version and leaves exactly one active", async () => {
    const first = await draft();
    const second = await draft();

    const activated = await service().activate(first.id, AppScope.all(), audit);
    const replaced = await service().activate(second.id, AppScope.all(), audit);

    expect(activated.status).toBe("active");
    expect(activated.activated_at).not.toBeNull();
    expect(replaced.status).toBe("active");
    expect(await statuses()).toEqual(["retired", "active"]);
  });

  it("serializes two activations racing for the same App and OS", async () => {
    const first = await draft();
    const second = await draft();
    const third = await draft();

    const results = await Promise.allSettled([
      service().activate(first.id, AppScope.all(), audit),
      service().activate(second.id, AppScope.all(), audit),
      service().activate(third.id, AppScope.all(), audit),
    ]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    expect((await statuses()).filter((status) => status === "active")).toHaveLength(1);
    expect((await statuses()).filter((status) => status === "retired")).toHaveLength(2);
  });

  it("refuses to activate a version that is not a draft and hides an App outside the scope", async () => {
    const created = await draft();
    await service().activate(created.id, AppScope.all(), audit);

    await expect(service().activate(created.id, AppScope.all(), audit)).rejects.toMatchObject({
      response: { code: "FORMULA_VERSION_NOT_DRAFT", params: { status: "active" } },
    });
    const other = await draft();
    await expect(service().activate(other.id, AppScope.only([randomUUID()]), audit)).rejects.toMatchObject({
      response: { code: "FORMULA_VERSION_NOT_FOUND" },
    });
    expect(await statuses()).toEqual(["active", "draft"]);
  });

  it("leaves an active version frozen: the database refuses to edit its weights", async () => {
    const created = await draft();
    await service().activate(created.id, AppScope.all(), audit);

    await expect(
      pool.query("UPDATE formula_versions SET thresholds = '{}'::jsonb WHERE id = $1", [created.id]),
    ).rejects.toThrow(/immutable/);
  });

  it("answers APP_NOT_FOUND for an unknown App through the real apps table", async () => {
    await expect(
      service().createDraft(
        { app_id: randomUUID(), os: "android", weights: WEIGHTS, thresholds: THRESHOLDS },
        userId,
        AppScope.all(),
        audit,
      ),
    ).rejects.toMatchObject({ response: { code: "APP_NOT_FOUND" } });
  });
});
