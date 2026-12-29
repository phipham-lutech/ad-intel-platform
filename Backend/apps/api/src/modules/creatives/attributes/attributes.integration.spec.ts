import { Pool } from "pg";

import { AttributesService } from "./attributes.service";
import { AttributeCatalogService } from "./catalog.service";
import { NamingService } from "./naming.service";
import { PgAttributeRepository } from "./pg-attribute-repository";
import { PgCreativeDetailReader } from "./pg-creative-detail-reader";
import { PgCatalogRepository, PgNamingRepository } from "./pg-naming-repository";
import { PgAnalyticsReadRepository } from "../../analytics/pg-analytics-repository";
import { pendingFigures, pendingMetric } from "../../analytics/report.mapper";
import { AppScope } from "../../iam/rbac/app-scope";

import type { CreativeAnalytics } from "../../analytics/creative-analytics.mapper";

const url = process.env.ATTRIBUTES_TEST_DATABASE_URL;
const suite = url === undefined ? describe.skip : describe;

suite("Creative Attributes on real Postgres (needs ATTRIBUTES_TEST_DATABASE_URL with migrations applied)", () => {
  const pool = new Pool({ connectionString: url ?? "" });
  const attributes = new AttributesService(
    new PgAttributeRepository(pool),
    new AttributeCatalogService(new PgCatalogRepository(pool)),
  );
  const naming = new NamingService(
    new PgNamingRepository(pool),
    new AttributeCatalogService(new PgCatalogRepository(pool)),
    attributes,
  );
  const tag = `it-cre002-${String(Date.now())}`;
  let accountId = "";
  let stableAccountId = "";
  let appId = "";
  let otherAppId = "";
  let userId = "";
  let roleId = "";
  const creativeIds: string[] = [];
  const VIEW = { scope: AppScope.all(), query: {} };
  // data-core is not part of this suite: the figures are a fixed answer with nothing delivered.
  const noFigures: CreativeAnalytics = {
    spend: "0",
    ipm: pendingMetric(),
    hook_rate: pendingMetric(),
    impressions: pendingMetric(),
    ctr: pendingMetric(),
    cpm: pendingMetric(),
    platform_installs: pendingMetric(),
    platform_cpi: pendingMetric(),
    campaign_count: 0,
    first_delivery_date: null,
    last_delivery_date: null,
    last_synced_at: null,
    delivery: pendingFigures(),
    campaigns: [],
    ads: [],
  };
  const reader = (): PgCreativeDetailReader =>
    new PgCreativeDetailReader(pool, { creativeAnalytics: () => Promise.resolve(noFigures) });

  async function newCreative(displayName: string, account = accountId, withAds = true): Promise<string> {
    const creative = await pool.query<{ id: string }>("INSERT INTO creatives (display_name) VALUES ($1) RETURNING id", [
      displayName,
    ]);
    const id = creative.rows[0]?.id ?? "";
    creativeIds.push(id);
    const media = await pool.query<{ id: string }>(
      `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, creative_id)
       VALUES ('meta', $1, $2, 'video', $3) RETURNING id`,
      [account, `${tag}-${id}`, id],
    );
    await pool.query(
      "INSERT INTO creative_links (creative_id, platform_media_id, source, confidence) VALUES ($1, $2, 'manual', 1)",
      [id, media.rows[0]?.id],
    );
    if (withAds) {
      const campaign = await pool.query<{ id: string }>(
        `INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, name, status)
         VALUES ('meta', $1, $2, $3, 'c', 'ACTIVE') RETURNING id`,
        [account, `${tag}-camp-${id}`, appId],
      );
      await pool.query(
        `INSERT INTO ads (campaign_id, external_id, name, platform_media_id, status)
       VALUES ($1, $2, 'ad', $3, 'ACTIVE')`,
        [campaign.rows[0]?.id, `${tag}-ad-${id}`, media.rows[0]?.id],
      );
    }
    return id;
  }

  const rowsOf = async (creativeId: string): Promise<{ attribute: string; value: string; source: string }[]> =>
    (
      await pool.query<{ attribute: string; value: string; source: string }>(
        "SELECT attribute, value, source FROM creative_attributes WHERE creative_id = $1 ORDER BY attribute, source",
        [creativeId],
      )
    ).rows;

  beforeAll(async () => {
    appId =
      (
        await pool.query<{ id: string }>(
          "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', 'A', 'iaa') RETURNING id",
          [`${tag}.a`],
        )
      ).rows[0]?.id ?? "";
    otherAppId =
      (
        await pool.query<{ id: string }>(
          "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, 'android', 'B', 'iaa') RETURNING id",
          [`${tag}.b`],
        )
      ).rows[0]?.id ?? "";
    accountId =
      (
        await pool.query<{ id: string }>(
          `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
         VALUES ('meta', $1, 'acct', 'USD', 'UTC') RETURNING id`,
          [tag],
        )
      ).rows[0]?.id ?? "";
    const role = await pool.query<{ id: string }>("INSERT INTO roles (code, name) VALUES ($1, 'it') RETURNING id", [
      tag.replace(/-/g, "_").replace(/^it/, "it"),
    ]);
    roleId = role.rows[0]?.id ?? "";
    userId =
      (
        await pool.query<{ id: string }>(
          "INSERT INTO users (email, display_name, password_hash, role_id) VALUES ($1, 'it', 'x', $2) RETURNING id",
          [`${tag}@example.test`, roleId],
        )
      ).rows[0]?.id ?? "";
    stableAccountId = await newAccount("stable");
    await naming.create(
      {
        ad_account_id: stableAccountId,
        separator: "_",
        fields: [
          { attribute: "format", position: 1 },
          { attribute: "hook_type", position: 2 },
        ],
      },
      userId,
    );
  });

  async function newAccount(suffix: string): Promise<string> {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone)
       VALUES ('meta', $1, 'acct', 'USD', 'UTC') RETURNING id`,
      [`${tag}-${suffix}`],
    );
    return result.rows[0]?.id ?? "";
  }

  afterAll(async () => {
    const accounts = [accountId, stableAccountId];
    await pool.query("DELETE FROM creative_attributes WHERE creative_id = ANY($1::uuid[])", [creativeIds]);
    await pool.query("ALTER TABLE naming_conventions DISABLE TRIGGER naming_conventions_freeze");
    await pool.query("DELETE FROM naming_conventions WHERE ad_account_id = ANY($1::uuid[])", [accounts]);
    await pool.query("ALTER TABLE naming_conventions ENABLE TRIGGER naming_conventions_freeze");
    await pool.query("DELETE FROM creative_attribute_values WHERE created_by = $1", [userId]);
    await pool.query(
      "DELETE FROM ads WHERE campaign_id IN (SELECT id FROM campaigns WHERE ad_account_id = ANY($1::uuid[]))",
      [accounts],
    );
    await pool.query("DELETE FROM campaigns WHERE ad_account_id = ANY($1::uuid[])", [accounts]);
    await pool.query("DELETE FROM creative_links WHERE creative_id = ANY($1::uuid[])", [creativeIds]);
    await pool.query("DELETE FROM platform_media WHERE ad_account_id = ANY($1::uuid[])", [accounts]);
    await pool.query("DELETE FROM creatives WHERE id = ANY($1::uuid[])", [creativeIds]);
    await pool.query("DELETE FROM ad_accounts WHERE id = ANY($1::uuid[])", [accounts]);
    await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    // Only this suite's role: other suites sharing the database keep users on roles of the same name.
    await pool.query("DELETE FROM roles WHERE id = $1", [roleId]);
    await pool.query("DELETE FROM apps WHERE id = ANY($1::uuid[])", [[appId, otherAppId]]);
    await pool.end();
  });

  it("splits names with the active convention, records the version and queues what does not match", async () => {
    const matching = await newCreative("BS_UGC_question");
    const unmatched = await newCreative("something-else-entirely");
    const v1 = await naming.create(
      {
        ad_account_id: accountId,
        separator: "_",
        fields: [
          { attribute: "format", position: 1 },
          { attribute: "hook_type", position: 2 },
        ],
      },
      userId,
    );
    expect(v1.version).toBe(1);
    expect(await rowsOf(matching)).toEqual([
      { attribute: "format", value: "ugc", source: "naming" },
      { attribute: "hook_type", value: "question", source: "naming" },
    ]);
    const versions = await pool.query<{ naming_version_id: string }>(
      "SELECT DISTINCT naming_version_id::text FROM creative_attributes WHERE creative_id = $1",
      [matching],
    );
    expect(versions.rows).toEqual([{ naming_version_id: v1.id }]);
    expect(await rowsOf(unmatched)).toEqual([]);
    const queue = await attributes.listQueue({ adAccountId: accountId, limit: 50 });
    expect(queue.map((item) => item.creativeId)).toContain(unmatched);
    expect(queue.map((item) => item.creativeId)).not.toContain(matching);
  });

  it("keeps v1 attributes when v2 is written, and v2 picks up creatives that were still in the queue", async () => {
    const early = await newCreative("AA_motion_shock");
    await attributes.applyNaming(early);
    const before = await rowsOf(early);
    expect(before).toEqual([
      { attribute: "format", value: "motion", source: "naming" },
      { attribute: "hook_type", value: "shock", source: "naming" },
    ]);
    const late = await newCreative("BB_shock_motion");
    const v2 = await naming.create(
      {
        ad_account_id: accountId,
        separator: "_",
        fields: [
          { attribute: "format", position: 2 },
          { attribute: "hook_type", position: 1 },
        ],
      },
      userId,
    );
    expect(v2.version).toBe(2);
    expect(await rowsOf(early)).toEqual(before);
    expect(await rowsOf(late)).toEqual([
      { attribute: "format", value: "motion", source: "naming" },
      { attribute: "hook_type", value: "shock", source: "naming" },
    ]);
    const states = await pool.query<{ version: number; status: string }>(
      "SELECT version, status FROM naming_conventions WHERE ad_account_id = $1 ORDER BY version",
      [accountId],
    );
    expect(states.rows).toEqual([
      { version: 1, status: "retired" },
      { version: 2, status: "active" },
    ]);
  });

  it("refuses to edit or delete a Naming Convention version in the database", async () => {
    const current = (await naming.list(accountId))[0];
    await expect(
      pool.query("UPDATE naming_conventions SET fields = '{}'::jsonb WHERE id = $1", [current?.id]),
    ).rejects.toThrow(/immutable/);
    await expect(pool.query("UPDATE naming_conventions SET version = 99 WHERE id = $1", [current?.id])).rejects.toThrow(
      /immutable/,
    );
    await expect(pool.query("DELETE FROM naming_conventions WHERE id = $1", [current?.id])).rejects.toThrow(
      /immutable/,
    );
    await expect(
      pool.query("UPDATE naming_conventions SET status = 'retired' WHERE id = $1", [current?.id]),
    ).resolves.toBeDefined();
    await pool.query("UPDATE naming_conventions SET status = 'active' WHERE id = $1", [current?.id]);
  });

  it("makes the manual value win in creative_attributes_effective whatever the other sources say", async () => {
    const id = await newCreative("CC_ugc_question", stableAccountId);
    await attributes.applyNaming(id);
    await pool.query(
      `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
       VALUES ($1, 'format', 'ai', 'static', 0.99)`,
      [id],
    );
    const result = await attributes.updateManual(
      id,
      { attributes: [{ attribute: "format", value: "Gameplay" }] },
      { userId, appScope: AppScope.all() },
    );
    expect(result.before.find((row) => row.attribute === "format")).toMatchObject({ source: "naming", value: "ugc" });
    expect(result.after.find((row) => row.attribute === "format")).toMatchObject({
      source: "manual",
      value: "gameplay",
      confidence: "1.000",
    });
    const effective = await pool.query<{ source: string; value: string }>(
      "SELECT source, value FROM creative_attributes_effective WHERE creative_id = $1 AND attribute = 'format'",
      [id],
    );
    expect(effective.rows).toEqual([{ source: "manual", value: "gameplay" }]);
    expect(await rowsOf(id)).toHaveLength(4);
    const decided = await pool.query<{ decided_by: string }>(
      "SELECT decided_by::text FROM creative_attributes WHERE creative_id = $1 AND source = 'manual'",
      [id],
    );
    expect(decided.rows).toEqual([{ decided_by: userId }]);
  });

  it("applies App Scope: a creative outside the caller's Apps is not found", async () => {
    const id = await newCreative("DD_ugc_shock", stableAccountId);
    const body = { attributes: [{ attribute: "format", value: "ugc" }] };
    await expect(
      attributes.updateManual(id, body, { userId, appScope: AppScope.only([otherAppId]) }),
    ).rejects.toMatchObject({
      response: { code: "CREATIVE_NOT_FOUND" },
    });
    await expect(
      attributes.updateManual(id, body, { userId, appScope: AppScope.only([appId]) }),
    ).resolves.toBeDefined();
    await expect(attributes.updateManual(id, body, { userId, appScope: AppScope.only([]) })).rejects.toMatchObject({
      response: { code: "CREATIVE_NOT_FOUND" },
    });
  });

  it.each(["creative_id", "link"])("finds a creative whose media belongs to it only by %s", async (kept) => {
    const id = await newCreative(`HH-only-by-${kept}`, stableAccountId);
    await pool.query(
      kept === "link"
        ? "UPDATE platform_media SET creative_id = NULL WHERE creative_id = $1"
        : "DELETE FROM creative_links WHERE creative_id = $1",
      [id],
    );
    const repository = new PgAttributeRepository(pool);
    const analytics = new PgAnalyticsReadRepository(pool);

    for (const [scope, visible] of [
      [AppScope.all(), true],
      [AppScope.only([appId]), true],
      [AppScope.only([otherAppId]), false],
      [AppScope.only([]), false],
    ] as const) {
      expect(await repository.creativeVisible(id, scope)).toBe(visible);
      expect(await analytics.creativeVisible(scope, id)).toBe(visible);
    }
    const queued = async (adAccountId: string): Promise<string[]> =>
      (await attributes.listQueue({ adAccountId, limit: 200 })).map((item) => item.creativeId);
    expect(await queued(stableAccountId)).toContain(id);
    expect(await queued(accountId)).not.toContain(id);
  });

  it("splits an NFD name exactly like the NFC name", async () => {
    await pool.query(
      "INSERT INTO creative_attribute_values (attribute, value, created_by) VALUES ('hook_type', 'câu hỏi', $1) " +
        "ON CONFLICT DO NOTHING",
      [userId],
    );
    const nfc = await newCreative("EE_ugc_Câu hỏi".normalize("NFC"), stableAccountId);
    const nfd = await newCreative("EE_ugc_Câu hỏi".normalize("NFD"), stableAccountId);
    await attributes.applyNaming(nfc);
    await attributes.applyNaming(nfd);
    const strip = (rows: { attribute: string; value: string }[]): unknown =>
      rows.map(({ attribute, value }) => [attribute, value]);
    expect(strip(await rowsOf(nfd))).toEqual(strip(await rowsOf(nfc)));
    expect(strip(await rowsOf(nfc))).toEqual([
      ["format", "ugc"],
      ["hook_type", "câu hỏi"],
    ]);
  });

  it("lets only one of two concurrent naming writes land, so one creative never carries two versions", async () => {
    const id = await newCreative("GG_ugc_shock", stableAccountId);
    const repository = new PgAttributeRepository(pool);
    const [stable] = await naming.list(stableAccountId);
    const [current] = await naming.list(accountId);
    const results = await Promise.all([
      repository.writeNaming(id, stable?.id ?? "", [{ attribute: "format", value: "ugc" }]),
      repository.writeNaming(id, current?.id ?? "", [{ attribute: "hook_type", value: "shock" }]),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const versions = await pool.query(
      "SELECT DISTINCT naming_version_id FROM creative_attributes WHERE creative_id = $1 AND source = 'naming'",
      [id],
    );
    expect(versions.rows).toHaveLength(1);
  });

  it("re-parses on a new version a creative that only carries AI Attributes", async () => {
    const id = await newCreative("HH_motion_question");
    await pool.query(
      `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
       VALUES ($1, 'format', 'ai', 'static', 0.9)`,
      [id],
    );
    const queue = await attributes.listQueue({ adAccountId: accountId, limit: 50 });
    expect(queue.map((item) => item.creativeId)).not.toContain(id);
    const v3 = await naming.create(
      {
        ad_account_id: accountId,
        separator: "_",
        fields: [
          { attribute: "format", position: 1 },
          { attribute: "hook_type", position: 2 },
        ],
      },
      userId,
    );
    const rows = await pool.query<{ attribute: string; naming_version_id: string }>(
      `SELECT attribute, naming_version_id::text FROM creative_attributes
       WHERE creative_id = $1 AND source = 'naming' ORDER BY attribute`,
      [id],
    );
    expect(rows.rows).toEqual([
      { attribute: "format", naming_version_id: v3.id },
      { attribute: "hook_type", naming_version_id: v3.id },
    ]);
  });

  it("splits a creative whose only naming row was read from a ratio token, and the convention value wins", async () => {
    const id = await newCreative("JJ_motion_question_9x16 (2)");
    await pool.query(
      `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
       VALUES ($1, 'aspect_ratio', 'naming', '1x1', 0.95)`,
      [id],
    );
    const v4 = await naming.create(
      {
        ad_account_id: accountId,
        separator: "_",
        fields: [
          { attribute: "format", position: 1 },
          { attribute: "hook_type", position: 2 },
          { attribute: "aspect_ratio", position: 3 },
        ],
      },
      userId,
    );
    const rows = await pool.query<{ attribute: string; value: string; confidence: string; version: string }>(
      `SELECT attribute, value, confidence::text, naming_version_id::text AS version FROM creative_attributes
       WHERE creative_id = $1 AND source = 'naming' ORDER BY attribute`,
      [id],
    );
    expect(rows.rows).toEqual([
      { attribute: "aspect_ratio", value: "9x16", confidence: "1.000", version: v4.id },
      { attribute: "format", value: "motion", confidence: "1.000", version: v4.id },
      { attribute: "hook_type", value: "question", confidence: "1.000", version: v4.id },
    ]);
  });

  it("reads the detail of a creative with its effective attributes and linked media", async () => {
    const id = await newCreative("FF_ugc_shock", stableAccountId);
    await attributes.applyNaming(id);
    const detail = await reader().read(id, VIEW);
    expect(detail).toMatchObject({
      id,
      display_name: "FF_ugc_shock",
      kind: "video",
      platforms: ["meta"],
      spend: "0",
      platform_media: [expect.objectContaining({ platform: "meta", link_source: "manual", link_confidence: "1.000" })],
    });
    expect(detail?.attributes.map((row) => [row.attribute, row.source])).toEqual([
      ["format", "naming"],
      ["hook_type", "naming"],
    ]);
    expect(await reader().read("00000000-0000-4000-8000-000000000000", VIEW)).toBeNull();
  });

  it("lists the linked media newest first and keeps the kind of the oldest one", async () => {
    const id = await newCreative("FF_media_order", stableAccountId);
    await pool.query("UPDATE platform_media SET created_at = '2026-01-01' WHERE creative_id = $1", [id]);
    for (const day of ["2026-01-03", "2026-01-02"]) {
      const added = await pool.query<{ id: string }>(
        `INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, creative_id, created_at)
         VALUES ('meta', $1, $2, 'image', $3, $4) RETURNING id`,
        [stableAccountId, `${tag}-${id}-${day}`, id, day],
      );
      await pool.query(
        "INSERT INTO creative_links (creative_id, platform_media_id, source, confidence) VALUES ($1, $2, 'manual', 1)",
        [id, added.rows[0]?.id],
      );
    }
    const detail = await reader().read(id, VIEW);
    expect(detail?.platform_media.map((media) => media.external_ref)).toEqual([
      `${tag}-${id}-2026-01-03`,
      `${tag}-${id}-2026-01-02`,
      `${tag}-${id}`,
    ]);
    expect(detail?.kind).toBe("video");
  });

  it("returns what an ai value was based on, and nothing of the kind for other sources", async () => {
    const id = await newCreative("FF_basis", stableAccountId);
    await pool.query(
      `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, basis, evidence)
       VALUES ($1, 'hook_type', 'ai', 'conflict', 0.93, 'video_facts', $2::jsonb),
              ($1, 'cta', 'ai', 'watch_now', 0.5, 'thumbnail', '[]'::jsonb),
              ($1, 'concept', 'ai', 'revenge', 0.5, NULL, NULL),
              ($1, 'format', 'manual', 'film', 1, NULL, NULL),
              ($1, 'format', 'ai', 'ugc', 0.5, 'thumbnail', NULL)`,
      [
        id,
        JSON.stringify([
          { at_ms: 400, quote: "Sudden slap between two men" },
          { at_ms: "x", quote: "" },
        ]),
      ],
    );
    const rows = (await reader().read(id, VIEW))?.attributes ?? [];
    expect(rows).toEqual([
      { attribute: "concept", value: "revenge", source: "ai", confidence: "0.500", basis: null, evidence: null },
      { attribute: "cta", value: "watch_now", source: "ai", confidence: "0.500", basis: "thumbnail", evidence: [] },
      { attribute: "format", value: "film", source: "manual", confidence: "1.000", basis: null, evidence: null },
      {
        attribute: "hook_type",
        value: "conflict",
        source: "ai",
        confidence: "0.930",
        basis: "video_facts",
        evidence: [{ at_ms: 400, quote: "Sudden slap between two men" }],
      },
    ]);
  });

  it("previews a creative through the platform preview page of its newest Ad that has one", async () => {
    const id = await newCreative("FF_preview", stableAccountId);
    const detail = reader();
    expect((await detail.read(id, VIEW))?.preview_url).toBeNull();

    const ad = await pool.query<{ campaign_id: string; platform_media_id: string }>(
      "SELECT a.campaign_id, a.platform_media_id FROM ads a WHERE a.external_id = $1",
      [`${tag}-ad-${id}`],
    );
    const { campaign_id: campaignId, platform_media_id: mediaId } = ad.rows[0] ?? {};
    await pool.query("UPDATE ads SET preview_url = 'https://fb.me/older' WHERE external_id = $1", [`${tag}-ad-${id}`]);
    await pool.query(
      `INSERT INTO ads (campaign_id, external_id, name, platform_media_id, status, preview_url)
       VALUES ($1, $2, 'ad 2', $3, 'ACTIVE', 'https://fb.me/newer'), ($1, $4, 'ad 3', $3, 'ACTIVE', NULL)`,
      [campaignId, `${tag}-ad-${id}-2`, mediaId, `${tag}-ad-${id}-3`],
    );
    expect((await detail.read(id, VIEW))?.preview_url).toBe("https://fb.me/newer");
  });

  it("returns the summary the AI analysis stored, and no analysis before one finished", async () => {
    const id = await newCreative("FF_summary", stableAccountId);
    expect((await reader().read(id, VIEW))?.ai_analysis).toBeNull();
    await pool.query(
      `INSERT INTO creative_ai_analyses (creative_id, status, attempts, prompt_version, summary, applied_count)
       VALUES ($1, 'analyzed', 0, 'attrs-v2', 'Nữ chính bị tát giữa tiệc cưới.', 3)`,
      [id],
    );
    const analysis = (await reader().read(id, VIEW))?.ai_analysis;
    expect(analysis).toMatchObject({ model: null, summary: "Nữ chính bị tát giữa tiệc cưới." });
    expect(analysis?.raw).toMatchObject({ prompt_version: "attrs-v2", applied_count: 3 });
  });
});
