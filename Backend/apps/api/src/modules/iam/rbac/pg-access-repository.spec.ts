import { Pool } from "pg";

import { AppScope } from "./app-scope";
import { PgAccessRepository } from "./pg-access-repository";
import { ScopedCampaignRepository } from "./testing/scoped-campaign-repository";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../auth/testing/database-test-lock";

import type { DatabaseTestLock } from "../auth/testing/database-test-lock";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgAccessRepository integration tests are skipped");

const PREFIX = "iam003-repo-";
const ROLE = "iam003_repo_role";

suite("PgAccessRepository and App Scope against Postgres", () => {
  let pool: Pool;
  let repo: PgAccessRepository;
  let campaigns: ScopedCampaignRepository;
  let dbLock: DatabaseTestLock;
  let roleId: string;
  let bj: string;
  let sm: string;
  let campaignBj: string;
  let campaignSm: string;
  let campaignUnmapped: string;
  const userIds = new Map<string, string>();

  async function scalar(sql: string, values: unknown[] = []): Promise<string> {
    const result = await pool.query<{ id: string }>(sql, values);
    const row = result.rows[0];
    if (!row) throw new Error("expected one row");
    return row.id;
  }

  async function addUser(name: string, allApps = false): Promise<string> {
    const id = await scalar(
      "INSERT INTO users (email, display_name, password_hash, role_id, all_apps)" +
        " VALUES ($1, $2, 'x', $3, $4) RETURNING id",
      [`${PREFIX}${name}@lutech.vn`, name, roleId, allApps],
    );
    userIds.set(name, id);
    return id;
  }

  function userId(name: string): string {
    const id = userIds.get(name);
    if (!id) throw new Error(`no user ${name}`);
    return id;
  }

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM campaigns WHERE external_id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM ad_accounts WHERE external_id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM users WHERE email LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM apps WHERE store_id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM roles WHERE code = $1", [ROLE]);
  }

  beforeAll(async () => {
    dbLock = await acquireDatabaseTestLock(url ?? "");
    pool = new Pool({ connectionString: url });
    repo = new PgAccessRepository(pool);
    campaigns = new ScopedCampaignRepository(pool);
    await cleanup();
    roleId = await scalar("INSERT INTO roles (code, name) VALUES ($1, 'Repo role') RETURNING id", [ROLE]);
    await pool.query(
      "INSERT INTO role_permissions (role_id, permission) VALUES ($1, 'overview.view'), ($1, 'users.manage')",
      [roleId],
    );
    bj = await scalar(
      "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', 'BJ', 'iaa') RETURNING id",
      [`${PREFIX}bj`],
    );
    sm = await scalar(
      "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', 'SM', 'iaa') RETURNING id",
      [`${PREFIX}sm`],
    );
    const account = await scalar(
      "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)" +
        " VALUES ('meta', $1, 'Acct', 'USD', 'UTC') RETURNING id",
      [`${PREFIX}acct`],
    );
    const insertCampaign = (external: string, name: string, appId: string | null): Promise<string> =>
      scalar(
        "INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, name, status)" +
          " VALUES ('meta', $1, $2, $3, $4, 'active') RETURNING id",
        [account, `${PREFIX}${external}`, appId, name],
      );
    campaignBj = await insertCampaign("c-bj", "BJ campaign", bj);
    campaignSm = await insertCampaign("c-sm", "SM campaign", sm);
    campaignUnmapped = await insertCampaign("c-none", "Unmapped campaign", null);
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterAll(async () => {
    await cleanup();
    await pool.end();
    await dbLock.release();
  });

  describe("loadAccessRecord", () => {
    it("returns the raw role, grant, revoke and App Scope parts of an active user", async () => {
      const id = await addUser("parts");
      await pool.query(
        "INSERT INTO user_permission_overrides (user_id, permission, effect)" +
          " VALUES ($1, 'formulas.manage', 'grant'), ($1, 'users.manage', 'revoke')",
        [id],
      );
      await pool.query("INSERT INTO user_app_scope (user_id, app_id) VALUES ($1, $2)", [id, bj]);
      const record = await repo.loadAccessRecord(id);
      expect(record?.rolePermissions.sort()).toEqual(["overview.view", "users.manage"]);
      expect(record).toMatchObject({
        grants: ["formulas.manage"],
        revokes: ["users.manage"],
        allApps: false,
        appIds: [bj],
      });
    });

    it("returns null for a disabled user and for an unknown id", async () => {
      const id = await addUser("off");
      await pool.query("UPDATE users SET status = 'disabled' WHERE id = $1", [id]);
      expect(await repo.loadAccessRecord(id)).toBeNull();
      expect(await repo.loadAccessRecord("00000000-0000-4000-8000-0000000000ff")).toBeNull();
    });

    it("reads the all-Apps flag", async () => {
      expect((await repo.loadAccessRecord(await addUser("all", true)))?.allApps).toBe(true);
    });
  });

  describe("App Scope at the query layer", () => {
    it("a user scoped to BJ does not see the campaigns of SM or unmapped ones", async () => {
      const scope = AppScope.only([bj]);
      const list = await campaigns.list(scope);
      expect(list.map((campaign) => campaign.id)).toEqual([campaignBj]);
      expect(await campaigns.find(scope, campaignSm)).toBeNull();
      expect(await campaigns.find(scope, campaignUnmapped)).toBeNull();
      expect((await campaigns.find(scope, campaignBj))?.name).toBe("BJ campaign");
    });

    it("a user scoped to SM sees only SM", async () => {
      const list = await campaigns.list(AppScope.only([sm]));
      expect(list.map((campaign) => campaign.id)).toEqual([campaignSm]);
    });

    it("a user scoped to both Apps sees both but not the unmapped campaign", async () => {
      const list = await campaigns.list(AppScope.only([sm, bj]));
      expect(list.map((campaign) => campaign.id).sort()).toEqual([campaignBj, campaignSm].sort());
    });

    it("a user without any assigned App sees nothing", async () => {
      expect(await campaigns.list(AppScope.only([]))).toEqual([]);
    });

    it("an all-Apps user sees every campaign, including the unmapped one", async () => {
      const ids = (await campaigns.list(AppScope.all())).map((campaign) => campaign.id);
      expect(ids).toEqual(expect.arrayContaining([campaignBj, campaignSm, campaignUnmapped]));
    });

    it("builds the scope from the stored user record", async () => {
      const id = await addUser("scoped");
      await pool.query("INSERT INTO user_app_scope (user_id, app_id) VALUES ($1, $2)", [id, bj]);
      const record = await repo.loadAccessRecord(userId("scoped"));
      const scope = AppScope.fromAssignment(record?.allApps ?? true, record?.appIds ?? []);
      expect((await campaigns.list(scope)).map((campaign) => campaign.id)).toEqual([campaignBj]);
    });
  });
});
