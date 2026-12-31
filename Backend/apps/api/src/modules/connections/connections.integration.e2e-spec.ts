import { randomUUID } from "node:crypto";

import { SecretCipher } from "@adintel/platform-clients";
import { Redis } from "ioredis";
import { Pool } from "pg";

import { PgAdAccountRepository } from "./ad-accounts/pg-ad-account-repository";
import { CredentialService } from "./credentials/credential.service";
import { PgCredentialRepository } from "./credentials/pg-credential-repository";
import { AdjustMappingService } from "./mappings/adjust-mapping.service";
import { CampaignMappingService } from "./mappings/campaign-mapping.service";
import { RedisMappingEventPublisher } from "./mappings/mapping-event.publisher";
import { PgMappingRepository } from "./mappings/pg-mapping-repository";
import { CIPHER_KEY } from "./testing/connections-test-app";
import { scriptedConnectors, account } from "./testing/scripted-connectors";
import { acquireDatabaseTestLock, DATABASE_HOOK_TIMEOUT_MS } from "../iam/auth/testing/database-test-lock";
import { AppScope } from "../iam/rbac/app-scope";

import type { MappingEventPublisher } from "./mappings/mapping-event.publisher";
import type { DatabaseTestLock } from "../iam/auth/testing/database-test-lock";

const databaseUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const suite = databaseUrl && redisUrl ? describe : describe.skip;

if (!databaseUrl || !redisUrl)
  console.warn("TEST_DATABASE_URL/TEST_REDIS_URL not set: connections integration skipped");

const TAG = "con002-it-";
const META_BODY = {
  provider: "meta",
  kind: "system_user_token",
  label: `${TAG}meta`,
  secret: { access_token: "EAAB-integration", app_id: "1", app_secret: "s" },
};

suite("connections against real Postgres and Redis", () => {
  let pool: Pool;
  let redis: Redis;
  let lock: DatabaseTestLock;
  const connectors = scriptedConnectors();
  const cipher = new SecretCipher(CIPHER_KEY);
  const mappings = (): PgMappingRepository => new PgMappingRepository(pool);
  const credentials = (): CredentialService =>
    new CredentialService(new PgCredentialRepository(pool), connectors, cipher, () => new Date());
  const campaignsWith = (events: MappingEventPublisher): CampaignMappingService =>
    new CampaignMappingService(mappings(), events);

  async function cleanup(): Promise<void> {
    await pool.query("DELETE FROM data_health_alerts WHERE ref::text LIKE $1", [`%${TAG}%`]);
    await pool.query(
      "DELETE FROM agg_campaign_daily WHERE campaign_id IN (SELECT id FROM campaigns WHERE external_id LIKE $1)",
      [`${TAG}%`],
    );
    await pool.query("DELETE FROM campaigns WHERE external_id LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM ad_accounts WHERE external_id LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM credentials WHERE meta ->> 'label' LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM adjust_app_map WHERE adjust_app_token LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM apps WHERE store_id LIKE $1", [`${TAG}%`]);
  }

  async function addApp(name: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', $2, 'iaa') RETURNING id",
      [`${TAG}${randomUUID()}`, name],
    );
    return result.rows[0]?.id ?? "";
  }

  async function addCampaign(appId: string | null, source: "platform" | "manual"): Promise<string> {
    const external = `${TAG}${randomUUID()}`;
    const accountRow = await pool.query<{ id: string }>(
      "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)" +
        " VALUES ('meta', $1, 'x', 'USD', 'UTC') RETURNING id",
      [`${TAG}acct-${randomUUID()}`],
    );
    const result = await pool.query<{ id: string }>(
      `INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, app_mapping_source, name, status)
       VALUES ('meta', $1, $2, $3, $4, 'c', 'ACTIVE') RETURNING id`,
      [accountRow.rows[0]?.id, external, appId, source],
    );
    return result.rows[0]?.id ?? "";
  }

  async function campaignRow(id: string): Promise<{ app_id: string | null; app_mapping_source: string }> {
    const result = await pool.query<{ app_id: string | null; app_mapping_source: string }>(
      "SELECT app_id, app_mapping_source FROM campaigns WHERE id = $1",
      [id],
    );
    return result.rows[0] ?? { app_id: null, app_mapping_source: "" };
  }

  beforeAll(async () => {
    lock = await acquireDatabaseTestLock(databaseUrl ?? "");
    pool = new Pool({ connectionString: databaseUrl });
    redis = new Redis(redisUrl ?? "");
    await cleanup();
  }, DATABASE_HOOK_TIMEOUT_MS);

  afterEach(cleanup);

  afterAll(async () => {
    await cleanup();
    redis.disconnect();
    await pool.end();
    await lock.release();
  });

  it("lists the Campaigns without an App by their Spend of the last days, page by page", async () => {
    const spend = async (campaignId: string, daysAgo: number, usd: number): Promise<void> => {
      await pool.query(
        `INSERT INTO agg_campaign_daily (reporting_date, campaign_id, platform_code, spend_usd)
         VALUES ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - $2::int, $1, 'meta', $3)`,
        [campaignId, daysAgo, usd],
      );
    };
    const small = await addCampaign(null, "platform");
    const large = await addCampaign(null, "platform");
    const old = await addCampaign(null, "platform");
    const mapped = await addCampaign(await addApp("Mapped"), "platform");
    await addCampaign(null, "platform");
    await spend(small, 1, 5);
    await spend(large, 1, 4);
    await spend(large, 2, 4);
    await spend(old, 90, 900);
    await spend(mapped, 1, 900);

    const first = await mappings().listUnmappedCampaigns(90, 0, 1);
    const second = await mappings().listUnmappedCampaigns(90, 1, 1);
    expect(first).toEqual({ rows: [{ id: large, platform: "meta", name: "c", adAccountName: "x" }], total: 2 });
    expect(second.rows.map((row) => row.id)).toEqual([small]);
  });

  it("stores the secret encrypted and keeps Ad Accounts, ids and tracking on replace", async () => {
    connectors.meta.script = { accounts: [account(`${TAG}1`, "One"), account(`${TAG}2`, "Two")] };
    const created = await credentials().create(META_BODY);
    const stored = await pool.query<{ secret_enc: string; meta: Record<string, unknown> }>(
      "SELECT secret_enc, meta FROM credentials WHERE id = $1",
      [created.id],
    );
    expect(stored.rows[0]?.secret_enc).not.toContain("EAAB-integration");
    expect(JSON.parse(cipher.decrypt(stored.rows[0]?.secret_enc ?? ""))).toEqual(META_BODY.secret);

    const accounts = new PgAdAccountRepository(pool);
    const before = await accounts.list({
      platform: "meta",
      isTracked: undefined,
      search: undefined,
      offset: 0,
      limit: 200,
    });
    const first = before.find((row) => row.externalId === `${TAG}1`);
    await accounts.setTracked(first?.id ?? "", true);

    connectors.meta.script = { accounts: [account(`${TAG}1`, "One renamed"), account(`${TAG}3`, "Three")] };
    const replaced = await credentials().replace(created.id, {
      ...META_BODY,
      secret: { ...META_BODY.secret, access_token: "EAAB-rotated" },
    });

    expect(replaced.id).toBe(created.id);
    expect(replaced.rotated_at).not.toBeNull();
    const after = (
      await accounts.list({ platform: "meta", isTracked: undefined, search: undefined, offset: 0, limit: 200 })
    ).filter((row) => row.externalId.startsWith(TAG));
    expect(after.map((row) => row.externalId).sort()).toEqual([`${TAG}1`, `${TAG}2`, `${TAG}3`]);
    expect(after.find((row) => row.externalId === `${TAG}1`)).toMatchObject({
      id: first?.id,
      name: "One renamed",
      isTracked: true,
      credentialId: created.id,
    });
    expect(after.find((row) => row.externalId === `${TAG}2`)?.credentialId).toBe(created.id);
  });

  it("does not take an Ad Account away from another active credential", async () => {
    connectors.meta.script = { accounts: [account(`${TAG}shared`)] };
    const first = await credentials().create(META_BODY);
    const second = await credentials().create({ ...META_BODY, label: `${TAG}second` });

    const rows = await pool.query<{ credential_id: string }>(
      "SELECT credential_id FROM ad_accounts WHERE external_id = $1",
      [`${TAG}shared`],
    );

    expect(rows.rows).toEqual([{ credential_id: first.id }]);
    expect(second.id).not.toBe(first.id);
  });

  it("turns a credential off and on, then deletes it without losing its Ad Accounts", async () => {
    connectors.meta.script = { accounts: [account(`${TAG}kept`)] };
    const { id } = await credentials().create(META_BODY);
    await pool.query("UPDATE ad_accounts SET is_tracked = true WHERE external_id = $1", [`${TAG}kept`]);
    await pool.query(
      `UPDATE credentials SET meta = meta || '{"last_error_code": "X", "last_error": {"code": "X"}}' WHERE id = $1`,
      [id],
    );
    const noAudit = (): void => undefined;

    expect(await credentials().update(id, { status: "disabled" }, noAudit)).toMatchObject({ status: "disabled" });
    const on = await credentials().update(id, { status: "active" }, noAudit);
    expect(on).toMatchObject({ status: "active", last_error_code: null, label: META_BODY.label });
    const meta = await pool.query<{ meta: object }>("SELECT meta FROM credentials WHERE id = $1", [id]);
    expect(meta.rows[0]?.meta).not.toHaveProperty("last_error");

    await credentials().remove(id, noAudit);
    const kept = await pool.query("SELECT credential_id, is_tracked FROM ad_accounts WHERE external_id = $1", [
      `${TAG}kept`,
    ]);
    expect(kept.rows).toEqual([{ credential_id: null, is_tracked: true }]);
    await expect(credentials().remove(id, noAudit)).rejects.toMatchObject({
      response: { code: "CREDENTIAL_NOT_FOUND" },
    });
  });

  it("accepts adjust and ads_management credentials and rejects unknown platform codes", async () => {
    connectors.adjust.script = { accounts: [] };

    const created = await credentials().create({
      provider: "adjust",
      kind: "api_token",
      label: `${TAG}adjust`,
      secret: { api_token: "t" },
    });

    expect(created.provider).toBe("adjust");
    await expect(
      pool.query("INSERT INTO credentials (platform_code, kind, secret_enc) VALUES ('nope', 'k', 'x')"),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("saves one Adjust token per App and honours the unique token", async () => {
    const one = await addApp("One");
    const two = await addApp("Two");
    const service = new AdjustMappingService(mappings(), {
      publishMappingChanged: () => Promise.resolve(),
      publishAdjustTokenSet: () => Promise.resolve(),
    });

    const saved = await service.set(one, { adjust_app_token: `${TAG}tok` }, AppScope.all());
    await expect(service.set(two, { adjust_app_token: `${TAG}tok` }, AppScope.all())).rejects.toMatchObject({
      response: { code: "ADJUST_TOKEN_IN_USE" },
    });
    const scoped = await service.list(AppScope.only([two]));

    expect(saved).toMatchObject({ app_id: one, adjust_app_token: `${TAG}tok`, os: "android" });
    expect(scoped.items.map((item) => item.app_id)).toEqual([two]);
  });

  it("turns a token the worker matched into a manual one when an admin changes it", async () => {
    const app = await addApp("Matched");
    await pool.query("INSERT INTO adjust_app_map (app_id, adjust_app_token, source) VALUES ($1, $2, 'auto')", [
      app,
      `${TAG}auto`,
    ]);
    const service = new AdjustMappingService(mappings(), {
      publishMappingChanged: () => Promise.resolve(),
      publishAdjustTokenSet: () => Promise.resolve(),
    });
    const listed = await service.list(AppScope.only([app]));
    expect(listed.items).toEqual([
      expect.objectContaining({ adjust_app_token: `${TAG}auto`, adjust_token_source: "auto" }),
    ]);

    const saved = await service.set(app, { adjust_app_token: `${TAG}hand` }, AppScope.all());
    expect(saved).toMatchObject({ adjust_app_token: `${TAG}hand`, adjust_token_source: "manual" });
  });

  it("matches the Apps without an Adjust token and never replaces a token saved meanwhile", async () => {
    const [free, taken, clash] = [await addApp("Free"), await addApp("Taken"), await addApp("Clash")];
    const campaign = await addCampaign(free, "platform");
    const unmapped = await addCampaign(null, "platform");
    const externalIds = await pool.query<{ external_id: string }>(
      "SELECT external_id FROM campaigns WHERE id = ANY($1::uuid[]) ORDER BY app_id NULLS LAST",
      [[campaign, unmapped]],
    );
    const ids = externalIds.rows.map((row) => row.external_id);
    expect(await mappings().appsOfCampaigns([...ids, `${TAG}none`])).toEqual(new Map([[ids[0], free]]));

    await pool.query("INSERT INTO adjust_app_map (app_id, adjust_app_token) VALUES ($1, $2)", [taken, `${TAG}hand`]);
    const missing = (await mappings().listAppsWithoutAdjustToken()).map((app) => app.appId);
    expect(missing).toEqual(expect.arrayContaining([free, clash]));
    expect(missing).not.toContain(taken);
    expect((await mappings().heldAdjustTokens()).has(`${TAG}hand`)).toBe(true);

    const saved = await mappings().saveMatchedAdjustTokens([
      { appId: free, appToken: `${TAG}free` },
      { appId: taken, appToken: `${TAG}other` },
      { appId: clash, appToken: `${TAG}hand` },
    ]);
    expect(saved).toEqual([free]);
    const rows = await pool.query(
      "SELECT app_id, adjust_app_token, source FROM adjust_app_map WHERE app_id = ANY($1::uuid[]) ORDER BY source",
      [[free, taken, clash]],
    );
    expect(rows.rows).toEqual([
      { app_id: free, adjust_app_token: `${TAG}free`, source: "auto" },
      { app_id: taken, adjust_app_token: `${TAG}hand`, source: "manual" },
    ]);
  });

  it("assigns an App by hand, publishes mapping.changed to the events stream and resolves the alert", async () => {
    const app = await addApp("Puzzle");
    const campaign = await addCampaign(null, "platform");
    await pool.query("INSERT INTO data_health_alerts (kind, ref) VALUES ('unmapped_campaign', $1::jsonb)", [
      JSON.stringify({ campaign_id: campaign, tag: TAG }),
    ]);

    const view = await campaignsWith(new RedisMappingEventPublisher(redis)).assign(
      campaign,
      { app_id: app },
      AppScope.all(),
    );

    expect(view).toEqual({ campaign_id: campaign, app_id: app, app_mapping_source: "manual" });
    expect(await campaignRow(campaign)).toEqual({ app_id: app, app_mapping_source: "manual" });
    const alert = await pool.query<{ status: string }>(
      "SELECT status FROM data_health_alerts WHERE ref ->> 'campaign_id' = $1",
      [campaign],
    );
    expect(alert.rows).toEqual([{ status: "resolved" }]);
    const entries = await redis.xrevrange("events", "+", "-", "COUNT", 20);
    const payloads = entries.map(([, fields]) => JSON.parse(fields[1] ?? "{}") as Record<string, unknown>);
    expect(payloads.find((event) => event.campaign_id === campaign)).toMatchObject({
      type: "mapping.changed",
      schema_version: 1,
      previous_app_id: null,
      app_id: app,
      app_mapping_source: "manual",
    });
  });

  it("rolls the assignment back when mapping.changed cannot be published", async () => {
    const app = await addApp("Puzzle");
    const campaign = await addCampaign(null, "platform");
    const failing: MappingEventPublisher = {
      publishMappingChanged: () => Promise.reject(new Error("redis down")),
      publishAdjustTokenSet: () => Promise.resolve(),
    };

    await expect(campaignsWith(failing).assign(campaign, { app_id: app }, AppScope.all())).rejects.toThrow(
      "redis down",
    );

    expect(await campaignRow(campaign)).toEqual({ app_id: null, app_mapping_source: "platform" });
  });

  it("keeps a manual assignment when the platform reports another app and raises one open conflict alert", async () => {
    const manual = await addApp("Manual");
    const platform = await addApp("Platform");
    const campaign = await addCampaign(null, "platform");
    const events: MappingEventPublisher = {
      publishMappingChanged: () => Promise.resolve(),
      publishAdjustTokenSet: () => Promise.resolve(),
    };
    const service = campaignsWith(events);
    await service.assign(campaign, { app_id: manual }, AppScope.all());

    const first = await service.reconcilePlatformApp(campaign, platform);
    const second = await service.reconcilePlatformApp(campaign, platform);

    expect([first, second]).toEqual(["conflict_kept_manual", "conflict_kept_manual"]);
    expect(await campaignRow(campaign)).toEqual({ app_id: manual, app_mapping_source: "manual" });
    const alerts = await pool.query<{ ref: Record<string, string>; status: string }>(
      "SELECT ref, status FROM data_health_alerts WHERE kind = 'app_mapping_conflict' AND ref ->> 'campaign_id' = $1",
      [campaign],
    );
    expect(alerts.rows).toEqual([
      { ref: { campaign_id: campaign, manual_app_id: manual, platform_app_id: platform }, status: "open" },
    ]);
  });

  it("lists tracked Ad Accounts first, then by platform status, then by the latest Spend", async () => {
    const add = (name: string, isTracked: boolean, status: string, spendAt: string | null): Promise<unknown> =>
      pool.query(
        "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, is_tracked, platform_status," +
          " last_seen_spend_at) VALUES ('meta', $1, $1, 'USD', 'UTC', $2, $3, $4)",
        [`${TAG}${name}`, isTracked, status, spendAt],
      );
    await add("off-inactive", false, "inactive", "2026-12-03T00:00:00Z");
    await add("off-unknown", false, "unknown", null);
    await add("off-active", false, "active", null);
    await add("off-active-spend", false, "active", "2026-12-01T00:00:00Z");
    await add("on-inactive", true, "inactive", "2026-12-03T00:00:00Z");
    await add("on-active", true, "active", null);

    const rows = await new PgAdAccountRepository(pool).list({
      platform: undefined,
      isTracked: undefined,
      search: TAG,
      offset: 0,
      limit: 50,
    });

    expect(rows.map((row) => row.name.slice(TAG.length))).toEqual([
      "on-active",
      "on-inactive",
      "off-active-spend",
      "off-active",
      "off-unknown",
      "off-inactive",
    ]);
  });

  it("sums up the Ad Accounts by platform status and tracking state", async () => {
    const accounts = new PgAdAccountRepository(pool);
    const before = await accounts.summary();
    const add = (name: string, isTracked: boolean, status: string): Promise<unknown> =>
      pool.query(
        "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone, is_tracked, platform_status)" +
          " VALUES ('meta', $1, $1, 'USD', 'UTC', $2, $3)",
        [`${TAG}${name}`, isTracked, status],
      );
    await add("sum-active-on", true, "active");
    await add("sum-active-off", false, "active");
    await add("sum-inactive-on", true, "inactive");
    await add("sum-unknown-off", false, "unknown");

    const after = await accounts.summary();

    expect(after).toEqual({
      total: before.total + 4,
      active: before.active + 2,
      inactive: before.inactive + 1,
      unknown: before.unknown + 1,
      tracked: before.tracked + 2,
    });
  });
});
