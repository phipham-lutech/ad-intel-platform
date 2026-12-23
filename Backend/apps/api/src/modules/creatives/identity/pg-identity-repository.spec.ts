import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { PgCreativeIdentityRepository } from "./pg-identity-repository";
import { AppScope } from "../../iam/rbac/app-scope";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgCreativeIdentityRepository integration tests are skipped");

suite("PgCreativeIdentityRepository against Postgres", () => {
  let pool: Pool;
  let repo: PgCreativeIdentityRepository;
  let accountId: string;
  let appA: string;
  let appB: string;
  let campaignA: string;
  let campaignB: string;
  const tag = randomUUID().slice(0, 8);
  const actor = randomUUID();
  const everything = AppScope.all();
  let counter = 0;

  async function scalar(sql: string, values: unknown[] = []): Promise<string> {
    const row = (await pool.query<{ id: string }>(sql, values)).rows[0];
    if (!row) throw new Error("expected a row");
    return row.id;
  }

  async function creative(name: string): Promise<string> {
    return scalar("INSERT INTO creatives (display_name) VALUES ($1) RETURNING id", [`${tag} ${name}`]);
  }

  async function media(
    creativeId: string,
    ref: string,
    options: { source?: string; platform?: string; campaign?: string; adName?: string } = {},
  ): Promise<string> {
    counter += 1;
    const id = await scalar(
      `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, thumbnail_url, creative_id)
       VALUES ($1, $2, $3, 'image', $4, $5) RETURNING id`,
      [options.platform ?? "meta", accountId, `${tag}-${ref}`, `https://cdn.example.com/${tag}/${ref}.jpg`, creativeId],
    );
    await pool.query(
      `INSERT INTO creative_links (creative_id, platform_media_id, source, confidence)
       VALUES ($1, $2, $3, 0.970)`,
      [creativeId, id, options.source ?? "phash"],
    );
    if (options.campaign !== undefined) {
      await pool.query(
        `INSERT INTO ads (campaign_id, external_id, name, platform_media_id, status)
         VALUES ($1, $2, $3, $4, 'ACTIVE')`,
        [options.campaign, `${tag}-ad-${String(counter)}`, options.adName ?? "ad", id],
      );
    }
    return id;
  }

  async function row(
    mediaId: string,
  ): Promise<{ creative_id: string | null; source: string; decided_by: string | null }> {
    const result = await pool.query<{ creative_id: string | null; source: string; decided_by: string | null }>(
      `SELECT pm.creative_id, cl.source, cl.decided_by
         FROM platform_media pm LEFT JOIN creative_links cl ON cl.platform_media_id = pm.id
        WHERE pm.id = $1`,
      [mediaId],
    );
    const found = result.rows[0];
    if (!found) throw new Error("no media row");
    return found;
  }

  async function exists(creativeId: string): Promise<boolean> {
    return (await pool.query("SELECT 1 FROM creatives WHERE id = $1", [creativeId])).rowCount === 1;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    repo = new PgCreativeIdentityRepository(pool);
    accountId = await scalar(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
       VALUES ('meta', $1, 'CRE-001 api test', 'USD', 'UTC') RETURNING id`,
      [`cre001-api-${tag}`],
    );
    appA = await scalar(
      "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', 'A', 'iaa') RETURNING id",
      [`cre001.a.${tag}`],
    );
    appB = await scalar(
      "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', 'B', 'iaa') RETURNING id",
      [`cre001.b.${tag}`],
    );
    campaignA = await scalar(
      `INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, name, status)
       VALUES ('meta', $1, $2, $3, 'A', 'ACTIVE') RETURNING id`,
      [accountId, `${tag}-ca`, appA],
    );
    campaignB = await scalar(
      `INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, name, status)
       VALUES ('meta', $1, $2, $3, 'B', 'ACTIVE') RETURNING id`,
      [accountId, `${tag}-cb`, appB],
    );
  });

  afterAll(async () => {
    await pool.query(
      "DELETE FROM agg_creative_daily WHERE creative_id IN (SELECT id FROM creatives WHERE display_name LIKE $1)",
      [`${tag}%`],
    );
    await pool.query(
      "DELETE FROM fact_cohort_daily WHERE creative_id IN (SELECT id FROM creatives WHERE display_name LIKE $1)",
      [`${tag}%`],
    );
    await pool.query("DELETE FROM ads WHERE campaign_id = ANY($1::uuid[])", [[campaignA, campaignB]]);
    await pool.query("DELETE FROM campaigns WHERE id = ANY($1::uuid[])", [[campaignA, campaignB]]);
    await pool.query("DELETE FROM platform_media WHERE ad_account_id = $1", [accountId]);
    await pool.query("DELETE FROM creatives WHERE display_name LIKE $1", [`${tag}%`]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1", [accountId]);
    await pool.query("DELETE FROM apps WHERE id = ANY($1::uuid[])", [[appA, appB]]);
    await pool.end();
  });

  describe("merge", () => {
    it("re-points the Platform Media of the sources, records manual links and deletes the empty sources", async () => {
      const target = await creative("target");
      const source = await creative("source");
      const keep = await media(target, "m-keep");
      const moved = await media(source, "m-moved", { platform: "tiktok" });

      const result = await repo.merge(everything, { targetId: target, sourceIds: [source], actorId: actor });

      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.movedMediaIds).toEqual([moved]);
      expect(result.removedCreativeIds).toEqual([source]);
      expect(result.retainedCreativeIds).toEqual([]);
      expect(result.creative.media.map((item) => [item.id, item.linkSource])).toEqual([
        [keep, "phash"],
        [moved, "manual"],
      ]);
      expect(await row(moved)).toEqual({ creative_id: target, source: "manual", decided_by: actor });
      expect(await row(keep)).toMatchObject({ creative_id: target, source: "phash" });
      expect(await exists(source)).toBe(false);
    });

    it("carries Attributes the target does not have and keeps the target's own", async () => {
      const target = await creative("attr-target");
      const source = await creative("attr-source");
      await media(target, "a1");
      await media(source, "a2");
      await pool.query(
        `INSERT INTO creative_attributes (creative_id, attribute, source, value) VALUES
           ($1, 'cta', 'manual', 'install now'), ($2, 'cta', 'manual', 'play'), ($2, 'concept', 'manual', 'ugc')`,
        [target, source],
      );
      await pool.query(
        `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, basis, evidence)
         VALUES ($1, 'hook_type', 'ai', 'conflict', 0.93, 'video_facts', '[{"at_ms": 400, "quote": "A slap"}]')`,
        [source],
      );
      const result = await repo.merge(everything, { targetId: target, sourceIds: [source], actorId: actor });
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.creative.attributes.map((item) => [item.attribute, item.value])).toEqual([
        ["concept", "ugc"],
        ["cta", "install now"],
        ["hook_type", "conflict"],
      ]);
      expect(result.creative.attributes[2]).toMatchObject({
        basis: "video_facts",
        evidence: [{ at_ms: 400, quote: "A slap" }],
      });
    });

    it("keeps a source that install facts still point at as an empty Creative instead of failing", async () => {
      const target = await creative("ref-target");
      const source = await creative("ref-source");
      await media(target, "r1");
      await media(source, "r2");
      // fact_cohort_daily has no ON DELETE action for creative_id, so a Creative with installs cannot be deleted.
      await pool.query(
        `INSERT INTO fact_cohort_daily
           (install_date, campaign_id, creative_id, app_id, os, is_skan, attributed_installs)
         VALUES ('2026-12-01', $1, $2, $3, 'android', false, 5)`,
        [campaignA, source, appA],
      );
      const result = await repo.merge(everything, { targetId: target, sourceIds: [source], actorId: actor });
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.removedCreativeIds).toEqual([]);
      expect(result.retainedCreativeIds).toEqual([source]);
      expect(await exists(source)).toBe(true);
      expect(result.creative.media).toHaveLength(2);
    });

    it("deletes a source whose only rollup rows cascade away with it", async () => {
      const target = await creative("roll-target");
      const source = await creative("roll-source");
      await media(target, "rl1");
      await media(source, "rl2");
      // agg_creative_daily is ON DELETE CASCADE (migration core_007): the rollup describes a Creative that is gone.
      await pool.query(
        `INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd)
         VALUES ('2026-12-01', $1, 'meta', $2, 'android', 10)`,
        [source, appA],
      );
      const result = await repo.merge(everything, { targetId: target, sourceIds: [source], actorId: actor });
      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.removedCreativeIds).toEqual([source]);
      expect(result.retainedCreativeIds).toEqual([]);
      expect(await exists(source)).toBe(false);
    });

    it("reports not_found and changes nothing when a Creative is missing", async () => {
      const target = await creative("nf-target");
      const moved = await media(target, "nf1");
      const result = await repo.merge(everything, { targetId: target, sourceIds: [randomUUID()], actorId: actor });
      expect(result).toEqual({ status: "not_found" });
      expect((await row(moved)).creative_id).toBe(target);
    });

    it("only touches Creatives that run entirely inside the caller's App Scope", async () => {
      const mine = await creative("scope-mine");
      await media(mine, "s1", { campaign: campaignA });
      const sibling = await creative("scope-sibling");
      await media(sibling, "s2", { campaign: campaignA });
      const theirs = await creative("scope-theirs");
      const theirMedia = await media(theirs, "s3", { campaign: campaignB });
      const mixed = await creative("scope-mixed");
      await media(mixed, "s4", { campaign: campaignA });
      await media(mixed, "s5", { campaign: campaignB });
      const noApp = await creative("scope-no-ads");
      await media(noApp, "s6");

      const onlyA = AppScope.only([appA]);
      for (const hidden of [theirs, mixed, noApp]) {
        expect(await repo.merge(onlyA, { targetId: mine, sourceIds: [hidden], actorId: actor })).toEqual({
          status: "not_found",
        });
      }
      expect((await row(theirMedia)).creative_id).toBe(theirs);
      const allowed = await repo.merge(onlyA, { targetId: mine, sourceIds: [sibling], actorId: actor });
      expect(allowed.status).toBe("ok");
      expect(await repo.merge(AppScope.only([]), { targetId: mine, sourceIds: [theirs], actorId: actor })).toEqual({
        status: "not_found",
      });
    });
  });

  describe("split", () => {
    it("moves the chosen Platform Media to a new Creative that the Evaluation join then uses", async () => {
      const original = await creative("split-original");
      const keep = await media(original, "p-keep", { campaign: campaignA });
      const moving = await media(original, "p-move", {
        platform: "tiktok",
        campaign: campaignA,
        adName: `${tag} Hook moved`,
      });

      const result = await repo.split(everything, { creativeId: original, platformMediaIds: [moving], actorId: actor });

      expect(result.status).toBe("ok");
      if (result.status !== "ok") return;
      expect(result.fromCreativeId).toBe(original);
      expect(result.creative.id).not.toBe(original);
      expect(result.creative.displayName).toBe(`${tag} Hook moved`);
      expect(await row(moving)).toEqual({ creative_id: result.creative.id, source: "manual", decided_by: actor });
      expect(await row(keep)).toMatchObject({ creative_id: original, source: "phash" });

      const resolved = await pool.query<{ ad_name: string; creative_id: string }>(
        `SELECT a.external_id AS ad_name, pm.creative_id
           FROM ads a JOIN platform_media pm ON pm.id = a.platform_media_id
          WHERE pm.id = ANY($1::uuid[]) ORDER BY pm.external_ref`,
        [[keep, moving]],
      );
      expect(resolved.rows.map((item) => item.creative_id)).toEqual([original, result.creative.id]);
    });

    it("refuses Platform Media of another Creative, an emptying split and an unknown Creative", async () => {
      const first = await creative("split-first");
      const only = await media(first, "q1");
      const second = await creative("split-second");
      const stranger = await media(second, "q2");
      await media(second, "q3");

      expect(await repo.split(everything, { creativeId: first, platformMediaIds: [stranger], actorId: actor })).toEqual(
        {
          status: "media_not_in_creative",
          mediaIds: [stranger],
        },
      );
      expect(await repo.split(everything, { creativeId: first, platformMediaIds: [only], actorId: actor })).toEqual({
        status: "would_empty_creative",
      });
      expect(
        await repo.split(everything, { creativeId: randomUUID(), platformMediaIds: [only], actorId: actor }),
      ).toEqual({ status: "not_found" });
      expect((await row(only)).creative_id).toBe(first);
      expect((await row(stranger)).creative_id).toBe(second);
    });

    it("respects the App Scope", async () => {
      const theirs = await creative("split-theirs");
      const moving = await media(theirs, "t1", { campaign: campaignB });
      await media(theirs, "t2", { campaign: campaignB });
      expect(
        await repo.split(AppScope.only([appA]), { creativeId: theirs, platformMediaIds: [moving], actorId: actor }),
      ).toEqual({ status: "not_found" });
      expect((await row(moving)).creative_id).toBe(theirs);
    });
  });
});
