import { Pool } from "pg";

import { PgAnalyticsReadRepository } from "./pg-analytics-repository";
import { AppScope } from "../iam/rbac/app-scope";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgAnalyticsReadRepository integration tests are skipped");

const TAG = "api001-";

suite("PgAnalyticsReadRepository against Postgres", () => {
  let pool: Pool;
  let repo: PgAnalyticsReadRepository;
  let appBj: string;
  let appSm: string;
  let campaignBj: string;
  let campaignSm: string;
  let campaignUnmapped: string;
  let creative: string;
  let formula: string;

  async function scalar(sql: string, values: unknown[] = []): Promise<string> {
    const row = (await pool.query<{ id: string }>(sql, values)).rows[0];
    if (!row) throw new Error("expected one row");
    return row.id;
  }

  async function cleanup(): Promise<void> {
    await pool.query(
      "DELETE FROM recommendations WHERE evaluation_id IN (SELECT id FROM evaluations WHERE inputs_hash LIKE $1)",
      [`${TAG}%`],
    );
    await pool.query("DELETE FROM evaluations WHERE inputs_hash LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM ai_runs WHERE provider = $1", [`${TAG}provider`]);
    await pool.query(
      "DELETE FROM creative_attributes WHERE creative_id IN (SELECT id FROM creatives WHERE display_name LIKE $1)",
      [`${TAG}%`],
    );
    await pool.query("DELETE FROM platform_media WHERE external_ref LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM creatives WHERE display_name LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM campaigns WHERE external_id LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM formula_versions WHERE app_id IN (SELECT id FROM apps WHERE bundle_id LIKE $1)", [
      `${TAG}%`,
    ]);
    await pool.query("ALTER TABLE naming_conventions DISABLE TRIGGER naming_conventions_freeze");
    await pool.query(
      "DELETE FROM naming_conventions WHERE ad_account_id IN (SELECT id FROM ad_accounts WHERE external_id LIKE $1)",
      [`${TAG}%`],
    );
    await pool.query("ALTER TABLE naming_conventions ENABLE TRIGGER naming_conventions_freeze");
    await pool.query("DELETE FROM ad_accounts WHERE external_id LIKE $1", [`${TAG}%`]);
    await pool.query("DELETE FROM apps WHERE bundle_id LIKE $1", [`${TAG}%`]);
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    repo = new PgAnalyticsReadRepository(pool);
    await cleanup();
    appBj = await scalar(
      "INSERT INTO apps (bundle_id, os, name, monetization)" +
        " VALUES ($1, 'android', 'Bubble Jam', 'hybrid') RETURNING id",
      [`${TAG}bj`],
    );
    appSm = await scalar(
      "INSERT INTO apps (bundle_id, os, name, monetization) VALUES ($1, 'android', 'Sky Merge', 'iaa') RETURNING id",
      [`${TAG}sm`],
    );
    const account = await scalar(
      "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)" +
        " VALUES ('meta', $1, 'acc', 'USD', 'Asia/Ho_Chi_Minh') RETURNING id",
      [`${TAG}acc`],
    );
    const insertCampaign = (external: string, app: string | null): Promise<string> =>
      scalar(
        "INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, name, status)" +
          " VALUES ('meta', $1, $2, $3, $2, 'ACTIVE') RETURNING id",
        [account, `${TAG}${external}`, app],
      );
    campaignBj = await insertCampaign("c-bj", appBj);
    campaignSm = await insertCampaign("c-sm", appSm);
    campaignUnmapped = await insertCampaign("c-none", null);
    formula = await scalar(
      "INSERT INTO formula_versions (app_id, os, weights, thresholds, status, activated_at)" +
        " VALUES ($1, 'android', $2::jsonb, '{}'::jsonb, 'draft', NULL) RETURNING id",
      [appBj, JSON.stringify({ rev: 0.3, acq: 0.2, conv: 0.15, ret: 0.15, stab: 0.1, trust: 0.1 })],
    );
    creative = await scalar("INSERT INTO creatives (display_name) VALUES ($1) RETURNING id", [`${TAG}creative`]);
    await pool.query(
      "INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, thumbnail_url, creative_id)" +
        " VALUES ('meta', $1, $2, 'image', NULL, $4), ('meta', $1, $3, 'video', 'https://cdn.example.com/t.jpg', $4)",
      [account, `${TAG}m1`, `${TAG}m2`, creative],
    );
    const naming = await scalar(
      "INSERT INTO naming_conventions (ad_account_id, version, fields) VALUES ($1, 1, '[]'::jsonb) RETURNING id",
      [account],
    );
    await pool.query(
      "INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence) VALUES" +
        " ($1, 'hook_type', 'ai', 'statement', 0.6), ($1, 'hook_type', 'manual', 'question', 1)",
      [creative],
    );
    await pool.query(
      "INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, naming_version_id)" +
        " VALUES ($1, 'format', 'naming', 'ugc', 0.95, $2)",
      [creative, naming],
    );
    const evaluation = await scalar(
      "INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age," +
        " formula_version_id, peer_group_key, peer_size, score, label, inputs_hash)" +
        " VALUES ('2026-12-12', 'campaign', $1, $2, 'android', 'meta', 'd7', $3, 'pg', 10, 70, 'winner', $4)" +
        " RETURNING id",
      [campaignBj, appBj, formula, `${TAG}eval`],
    );
    const run = await scalar(
      "INSERT INTO ai_runs (purpose, provider, model, prompt_version) VALUES ('EVALUATION_EXPLAIN', $1, 'm', 'v1')" +
        " RETURNING id",
      [`${TAG}provider`],
    );
    await pool.query("INSERT INTO recommendations (evaluation_id, ai_run_id, verdict) VALUES ($1, $2, 'hold')", [
      evaluation,
      run,
    ]);
  });

  afterAll(async () => {
    await cleanup();
    await pool.end();
  });

  it("lists every App id and names the ones asked for", async () => {
    expect(await repo.allAppIds()).toEqual(expect.arrayContaining([appBj, appSm]));
    expect(await repo.appNames([appBj, appSm])).toEqual(
      new Map([
        [appBj, "Bubble Jam"],
        [appSm, "Sky Merge"],
      ]),
    );
    expect(await repo.appNames([])).toEqual(new Map());
  });

  it("finds a Campaign only inside the App Scope and never an unmapped one", async () => {
    expect(await repo.findCampaign(AppScope.only([appBj]), campaignBj)).toMatchObject({ id: campaignBj, appId: appBj });
    expect(await repo.findCampaign(AppScope.only([appBj]), campaignSm)).toBeNull();
    expect(await repo.findCampaign(AppScope.only([]), campaignBj)).toBeNull();
    expect(await repo.findCampaign(AppScope.all(), campaignSm)).toMatchObject({ appId: appSm });
    expect(await repo.findCampaign(AppScope.all(), campaignUnmapped)).toBeNull();
  });

  it("reads the formula weights as exact text, the latest Recommendation and the Creative facts", async () => {
    expect(await repo.formulaWeights(formula)).toEqual({
      rev: "0.3",
      acq: "0.2",
      conv: "0.15",
      ret: "0.15",
      stab: "0.1",
      trust: "0.1",
    });
    expect(await repo.latestCampaignRecommendation(campaignBj)).toMatchObject({ verdict: "hold", status: "shown" });
    expect(await repo.latestCampaignRecommendation(campaignSm)).toBeNull();

    const facts = (await repo.creativeFacts([creative])).get(creative);
    expect(facts).toMatchObject({ kind: "video", thumbnailUrl: "https://cdn.example.com/t.jpg" });
    expect(facts?.attributes).toEqual([
      { attribute: "format", value: "ugc", source: "naming", confidence: "0.950" },
      { attribute: "hook_type", value: "question", source: "manual", confidence: "1.000" },
    ]);
    expect(await repo.creativeFacts([])).toEqual(new Map());
  });
});
