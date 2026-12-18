import { randomUUID } from "node:crypto";

import { Pool } from "pg";

import { runEnrichmentApply } from "./enrichment-apply-job";
import { PgEnrichmentApplyStore } from "./pg-apply-store";
import { SqlEnrichmentStagingStore } from "../pullers/ads-management/staging-store";
import { creative } from "../pullers/ads-management/testing/fixture";
import { readyFacts, videoFacts, withFacts } from "../pullers/ads-management/testing/video-facts";

import type { EnrichmentApplyDeps } from "./enrichment-apply-job";
import type { EnrichmentApplyStore, StagedEnrichment, StagingCursor } from "./types";

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

if (!url) console.warn("TEST_DATABASE_URL not set: PgEnrichmentApplyStore integration tests are skipped");

// Shows the job only the rows this suite staged, so rows of other suites or developers sharing the database are
// neither read nor changed.
function scoped(inner: EnrichmentApplyStore, own: readonly string[]): EnrichmentApplyStore {
  return {
    loadCatalog: () => inner.loadCatalog(),
    transaction: (work) => inner.transaction(work),
    async listDue(after: StagingCursor | null, limit: number, now: Date): Promise<StagedEnrichment[]> {
      let cursor = after;
      for (;;) {
        const batch = await inner.listDue(cursor, limit, now);
        const last = batch.at(-1);
        if (!last) return [];
        const mine = batch.filter((item) => own.includes(item.creative.asset_id));
        if (mine.length > 0) return mine;
        cursor = { retry: last.retry, version: last.version, assetId: last.creative.asset_id };
      }
    },
  };
}

suite("enrichment apply against Postgres", () => {
  let pool: Pool;
  let staging: SqlEnrichmentStagingStore;
  let deps: EnrichmentApplyDeps;
  let accountId: string;
  let campaignId: string;
  const tag = randomUUID().slice(0, 8);
  const accountExternalId = `act_cre003_${tag}`;
  const assetIds: string[] = [];

  function item(index: number, updatedAt: string, refs: string[], overrides = {}) {
    const base = creative(index, updatedAt, {
      platform_refs: refs.map((external_ref) => ({
        platform: "META" as const,
        ad_account_external_id: accountExternalId,
        external_ref,
      })),
      ad_refs: [],
      ...overrides,
    });
    const unique = { ...base, asset_id: randomUUID() };
    assetIds.push(unique.asset_id);
    return unique;
  }

  async function addMedia(ref: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind)
       VALUES ('meta', $1, $2, 'video') RETURNING id`,
      [accountId, `${tag}-${ref}`],
    );
    return result.rows[0]?.id ?? "";
  }

  async function links(mediaId: string): Promise<{ source: string; creative_id: string; confidence: string }[]> {
    const result = await pool.query<{ source: string; creative_id: string; confidence: string }>(
      "SELECT source, creative_id, confidence::text FROM creative_links WHERE platform_media_id = $1",
      [mediaId],
    );
    return result.rows;
  }

  async function creativeOf(mediaId: string): Promise<string | null> {
    const result = await pool.query<{ creative_id: string | null }>(
      "SELECT creative_id FROM platform_media WHERE id = $1",
      [mediaId],
    );
    return result.rows[0]?.creative_id ?? null;
  }

  async function effective(creativeId: string, attribute: string): Promise<{ value: string; source: string } | null> {
    const result = await pool.query<{ value: string; source: string }>(
      "SELECT value, source FROM creative_attributes_effective WHERE creative_id = $1 AND attribute = $2",
      [creativeId, attribute],
    );
    return result.rows[0] ?? null;
  }

  function withRef(index: number, updatedAt: string, ref: string, overrides = {}) {
    return item(index, updatedAt, [`${tag}-${ref}`], overrides);
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: url });
    staging = new SqlEnrichmentStagingStore(pool);
    const account = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
       VALUES ('meta', $1, 'CRE-003 test account', 'USD', 'UTC') RETURNING id`,
      [accountExternalId],
    );
    accountId = account.rows[0]?.id ?? "";
    const campaign = await pool.query<{ id: string }>(
      `INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status)
       VALUES ('meta', $1, $2, 'CRE-003 campaign', 'ACTIVE') RETURNING id`,
      [accountId, `cre003-${tag}`],
    );
    campaignId = campaign.rows[0]?.id ?? "";
    deps = {
      store: scoped(new PgEnrichmentApplyStore(pool), assetIds),
      batchSize: 50,
      maxPerRun: 1000,
      giveUpDays: 7,
      retryMinutes: 30,
      staleRetryHours: 24,
      logger: { warn: () => undefined },
    };
  });

  afterAll(async () => {
    await pool.query("DELETE FROM creative_video_facts WHERE external_ref LIKE $1", [`${tag}-%`]);
    await pool.query("DELETE FROM video_analysis_requests WHERE external_ref LIKE $1", [`${tag}-%`]);
    await pool.query("DELETE FROM creative_enrichment_staging WHERE asset_id = ANY($1::uuid[])", [assetIds]);
    await pool.query(
      `DELETE FROM creatives WHERE id IN (
         SELECT creative_id FROM platform_media WHERE ad_account_id = $1 AND creative_id IS NOT NULL)`,
      [accountId],
    );
    await pool.query("DELETE FROM ads WHERE campaign_id = $1", [campaignId]);
    await pool.query("DELETE FROM platform_media WHERE ad_account_id = $1", [accountId]);
    await pool.query("DELETE FROM campaigns WHERE id = $1", [campaignId]);
    await pool.query("DELETE FROM ad_accounts WHERE id = $1", [accountId]);
    await pool.end();
  });

  it("links a matching media with source enrichment, writes attributes and closes the staging row", async () => {
    const mediaId = await addMedia("video_a");
    const asset = withRef(1, "2026-12-14T01:00:00Z", "video_a");
    await staging.upsertMany([asset]);

    const result = await runEnrichmentApply(deps);

    expect(result).toMatchObject({ applied: 1, createdCreatives: 1, relinkedMedia: 1, failed: 0 });
    const rows = await links(mediaId);
    expect(rows).toEqual([expect.objectContaining({ source: "enrichment", confidence: "1.000" })]);
    expect(await creativeOf(mediaId)).toBe(rows[0]?.creative_id);
    expect(await effective(rows[0]?.creative_id ?? "", "aspect_ratio")).toEqual({
      value: "9x16",
      source: "enrichment",
    });
    const staged = await pool.query("SELECT applied_at FROM creative_enrichment_staging WHERE asset_id = $1", [
      asset.asset_id,
    ]);
    expect(staged.rows[0]).toEqual({ applied_at: expect.any(Date) as Date });
    const created = await pool.query("SELECT display_name FROM creatives WHERE id = $1", [rows[0]?.creative_id]);
    expect(created.rows[0]).toEqual({ display_name: asset.original_name });
  });

  it("does not overwrite a manual attribute or a manual link", async () => {
    const manualMedia = await addMedia("video_manual");
    const freeMedia = await addMedia("video_free");
    const operatorCreative = (
      await pool.query<{ id: string }>("INSERT INTO creatives (display_name) VALUES ('operator') RETURNING id")
    ).rows[0]?.id;
    await pool.query(
      `INSERT INTO creative_links (creative_id, platform_media_id, source, confidence) VALUES ($1, $2, 'manual', 1)`,
      [operatorCreative, manualMedia],
    );
    await pool.query("UPDATE platform_media SET creative_id = $1 WHERE id = $2", [operatorCreative, manualMedia]);
    await pool.query(
      `INSERT INTO creative_attributes (creative_id, attribute, source, value)
       VALUES ($1, 'aspect_ratio', 'manual', '1x1')`,
      [operatorCreative],
    );
    const asset = item(2, "2026-12-14T02:00:00Z", [`${tag}-video_manual`, `${tag}-video_free`]);
    await staging.upsertMany([asset]);

    await runEnrichmentApply(deps);

    expect(await links(manualMedia)).toEqual([
      expect.objectContaining({ source: "manual", creative_id: operatorCreative }),
    ]);
    expect(await links(freeMedia)).toEqual([
      expect.objectContaining({ source: "enrichment", creative_id: operatorCreative }),
    ]);
    expect(await effective(operatorCreative ?? "", "aspect_ratio")).toEqual({ value: "1x1", source: "manual" });
    const sources = await pool.query<{ source: string; value: string }>(
      `SELECT source, value FROM creative_attributes
        WHERE creative_id = $1 AND attribute = 'aspect_ratio' ORDER BY source`,
      [operatorCreative],
    );
    expect(sources.rows).toEqual([
      { source: "enrichment", value: "9x16" },
      { source: "manual", value: "1x1" },
    ]);
  });

  it("finds Platform Media through an Ad, moves a pHash link and drops the Creative left empty", async () => {
    const viaAd = await addMedia("video_ad");
    const hashed = await addMedia("video_hashed");
    const keeper = (
      await pool.query<{ id: string }>("INSERT INTO creatives (display_name) VALUES ('old') RETURNING id")
    ).rows[0]?.id;
    const doomed = (
      await pool.query<{ id: string }>("INSERT INTO creatives (display_name) VALUES ('doomed') RETURNING id")
    ).rows[0]?.id;
    for (const [mediaId, creativeId] of [
      [viaAd, keeper],
      [hashed, doomed],
    ] as const) {
      await pool.query(
        `INSERT INTO creative_links (creative_id, platform_media_id, source, confidence) VALUES ($1, $2, 'phash', 0.9)`,
        [creativeId, mediaId],
      );
      await pool.query("UPDATE platform_media SET creative_id = $1 WHERE id = $2", [creativeId, mediaId]);
    }
    await pool.query(
      `INSERT INTO ads (campaign_id, external_id, name, platform_media_id, status) VALUES ($1, $2, 'ad', $3, 'ACTIVE')`,
      [campaignId, `ad-${tag}`, viaAd],
    );
    const asset = item(3, "2026-12-14T03:00:00Z", [`${tag}-video_hashed`], {
      ad_refs: [{ platform: "META", ad_account_external_id: accountExternalId, external_ad_id: `ad-${tag}` }],
    });
    await staging.upsertMany([asset]);

    const result = await runEnrichmentApply(deps);

    expect(result).toMatchObject({ applied: 1, createdCreatives: 0, relinkedMedia: 2 });
    expect(await links(viaAd)).toEqual([expect.objectContaining({ source: "enrichment", creative_id: keeper })]);
    expect(await links(hashed)).toEqual([expect.objectContaining({ source: "enrichment", creative_id: keeper })]);
    expect(await creativeOf(hashed)).toBe(keeper);
    const gone = await pool.query("SELECT 1 FROM creatives WHERE id = $1", [doomed]);
    expect(gone.rows).toHaveLength(0);
  });

  it("defers a pending row until its retry time, and rerunning an applied row changes nothing", async () => {
    const asset = withRef(4, "2026-12-14T04:00:00Z", "video_late");
    await staging.upsertMany([asset]);
    const start = Date.now();
    const at = (minutes: number) => (): Date => new Date(start + minutes * 60 * 1000);

    expect(await runEnrichmentApply({ ...deps, now: at(0) })).toMatchObject({ pending: 1, applied: 0 });
    const lateMedia = await addMedia("video_late");
    expect(await runEnrichmentApply({ ...deps, now: at(10) })).toMatchObject({ processed: 0 });
    expect(await runEnrichmentApply({ ...deps, now: at(31) })).toMatchObject({ applied: 1 });
    expect(await links(lateMedia)).toHaveLength(1);
    expect(await runEnrichmentApply({ ...deps, now: at(120) })).toMatchObject({ processed: 0 });
    expect(await links(lateMedia)).toHaveLength(1);
  });

  it("gives each asset its own Creative even when pHash grouped their media, and drops stale attributes", async () => {
    const first = await addMedia("cut_a");
    const second = await addMedia("cut_b");
    const assetA = withRef(5, "2026-12-14T05:00:00Z", "cut_a");
    await staging.upsertMany([assetA]);
    await runEnrichmentApply(deps);
    const creativeA = (await creativeOf(first)) ?? "";
    await pool.query(
      `INSERT INTO creative_links (creative_id, platform_media_id, source, confidence) VALUES ($1, $2, 'phash', 0.9)`,
      [creativeA, second],
    );
    await pool.query("UPDATE platform_media SET creative_id = $1 WHERE id = $2", [creativeA, second]);
    const assetB = withRef(6, "2026-12-14T06:00:00Z", "cut_b");
    await staging.upsertMany([assetB]);

    expect(await runEnrichmentApply(deps)).toMatchObject({ applied: 1, createdCreatives: 1, relinkedMedia: 1 });
    const creativeB = await creativeOf(second);
    expect(creativeB).not.toBe(creativeA);
    expect(await links(second)).toEqual([expect.objectContaining({ source: "enrichment", creative_id: creativeB })]);
    const owners = await pool.query<{ asset_id: string; creative_id: string }>(
      `SELECT asset_id::text, creative_id::text FROM creative_enrichment_staging
        WHERE asset_id = ANY($1::uuid[]) ORDER BY source_updated_at`,
      [[assetA.asset_id, assetB.asset_id]],
    );
    expect(owners.rows).toEqual([
      { asset_id: assetA.asset_id, creative_id: creativeA },
      { asset_id: assetB.asset_id, creative_id: creativeB },
    ]);

    await staging.upsertMany([
      { ...assetA, updated_at: "2026-12-14T07:00:00Z", media: { ...assetA.media, aspect_ratio: null } },
    ]);
    await runEnrichmentApply(deps);
    expect(await effective(creativeA, "aspect_ratio")).toBeNull();
  });

  it("stores video facts per Meta video, newest version wins, and closes the open analysis request", async () => {
    const video = `${tag}-vf1`;
    const factsRow = async () =>
      (
        await pool.query(
          `SELECT asset_id::text, status, error, facts_version, model, facts, analyzed_at, updated_at
             FROM creative_video_facts WHERE platform_code = 'meta' AND external_ref = $1`,
          [video],
        )
      ).rows[0] as Record<string, unknown> | undefined;
    await pool.query(
      `INSERT INTO video_analysis_requests (platform_code, external_ref, ad_account_external_id, request_id, status)
       VALUES ('meta', $1, $2, 'r-1', 'queued')`,
      [video, accountExternalId],
    );
    const ready = readyFacts(item(40, "2026-12-19T05:00:00Z", [video]));
    await staging.upsertMany([ready]);

    await runEnrichmentApply(deps);

    expect(await factsRow()).toMatchObject({
      asset_id: ready.asset_id,
      status: "ready",
      error: null,
      facts_version: 1,
      model: "gemini/gemini-2.5-flash",
      facts: videoFacts(),
      analyzed_at: new Date("2026-12-19T03:10:00Z"),
    });
    const request = await pool.query("SELECT status, reason FROM video_analysis_requests WHERE external_ref = $1", [
      video,
    ]);
    expect(request.rows).toEqual([{ status: "done", reason: null }]);
    const firstWrite = (await factsRow())?.updated_at;

    const older = withFacts(item(41, "2026-12-19T01:00:00Z", [video]), {
      video_facts_status: "failed",
      video_facts_error: "timeout",
    });
    await staging.upsertMany([older]);
    await pool.query("UPDATE creative_enrichment_staging SET applied_at = NULL WHERE asset_id = $1", [ready.asset_id]);
    await runEnrichmentApply(deps);
    expect(await factsRow()).toMatchObject({ asset_id: ready.asset_id, status: "ready", updated_at: firstWrite });

    const newer = withFacts(item(42, "2026-12-19T09:00:00Z", [video]), {
      video_facts_status: "failed",
      video_facts_error: "not_permitted",
    });
    await staging.upsertMany([newer]);
    await runEnrichmentApply(deps);
    expect(await factsRow()).toMatchObject({ asset_id: newer.asset_id, status: "failed", error: "not_permitted" });
    expect((await factsRow())?.facts).toBeNull();
  });
});
