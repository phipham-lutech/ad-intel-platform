import { Pool } from "pg";

import { SqlEnrichmentAlerts } from "./alerts";
import { SqlEnrichmentStagingStore } from "./staging-store";
import { creative } from "./testing/fixture";
import { readyFacts, videoFacts, withFacts } from "./testing/video-facts";

const url = process.env.ENRICHMENT_TEST_DATABASE_URL;
const suite = url === undefined ? describe.skip : describe;

suite("enrichment staging and alerts on a real Postgres (needs ENRICHMENT_TEST_DATABASE_URL with migrations)", () => {
  const pool = new Pool({ connectionString: url ?? "" });
  const staging = new SqlEnrichmentStagingStore(pool);
  const alerts = new SqlEnrichmentAlerts(pool);
  // The fixture's asset ids. Other suites share the table with random ids, so every statement here keeps to these.
  const OWN = "asset_id::text LIKE '00000000-0000-4000-8000-%'";

  beforeEach(async () => {
    await pool.query(`DELETE FROM creative_enrichment_staging WHERE ${OWN}`);
    await pool.query("DELETE FROM data_health_alerts WHERE kind = 'enrichment_down'");
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM creative_enrichment_staging WHERE ${OWN}`);
    await pool.query("DELETE FROM data_health_alerts WHERE kind = 'enrichment_down'");
    await pool.end();
  });

  it("stores a contract fixture in the staging table with every field", async () => {
    const withAnalysis = creative(1, "2026-12-13T01:00:00Z");
    const withoutAnalysis = creative(2, "2026-12-13T02:00:00+07:00", {
      analysis: null,
      platform_refs: [],
      ad_refs: [],
    });
    expect(await staging.upsertMany([withAnalysis, withoutAnalysis])).toBe(2);

    const rows = await pool.query(
      `SELECT asset_id::text, sha256, original_name, mime_type, source_updated_at, naming, media, analysis,
              platform_refs, ad_refs, applied_at
       FROM creative_enrichment_staging WHERE ${OWN} ORDER BY asset_id`,
    );
    expect(rows.rows).toHaveLength(2);
    const [first, second] = rows.rows as Record<string, unknown>[];
    expect(first).toMatchObject({
      asset_id: withAnalysis.asset_id,
      sha256: withAnalysis.sha256,
      original_name: withAnalysis.original_name,
      mime_type: "video/mp4",
      naming: withAnalysis.naming,
      media: withAnalysis.media,
      analysis: withAnalysis.analysis,
      platform_refs: withAnalysis.platform_refs,
      ad_refs: withAnalysis.ad_refs,
      applied_at: null,
    });
    expect((first?.source_updated_at as Date).toISOString()).toBe("2026-12-13T01:00:00.000Z");
    expect(second?.analysis).toBeNull();
    expect((second?.source_updated_at as Date).toISOString()).toBe("2026-12-12T19:00:00.000Z");
    expect(second?.platform_refs).toEqual([]);
  });

  it("rewrites only newer rows and resets applied_at when a row changes", async () => {
    const original = creative(1, "2026-12-13T01:00:00Z");
    await staging.upsertMany([original]);
    await pool.query(`UPDATE creative_enrichment_staging SET applied_at = now() WHERE ${OWN}`);

    expect(await staging.upsertMany([original])).toBe(0);
    const applied = await pool.query(`SELECT applied_at FROM creative_enrichment_staging WHERE ${OWN}`);
    expect(applied.rows[0]).not.toEqual({ applied_at: null });

    const older = creative(1, "2026-12-13T00:00:00Z", { original_name: "older.mp4" });
    expect(await staging.upsertMany([older])).toBe(0);

    const newer = creative(1, "2026-12-13T05:00:00Z", { original_name: "newer.mp4" });
    expect(await staging.upsertMany([newer])).toBe(1);
    const row = await pool.query(`SELECT original_name, applied_at FROM creative_enrichment_staging WHERE ${OWN}`);
    expect(row.rows[0]).toEqual({ original_name: "newer.mp4", applied_at: null });
  });

  it("stores the video facts columns of a v2 item and leaves them NULL for a v1 item", async () => {
    const facts = videoFacts();
    const ready = readyFacts(creative(1, "2026-12-19T01:00:00Z"), facts);
    const failed = withFacts(creative(2, "2026-12-19T01:00:00Z"), {
      video_facts_status: "failed",
      video_facts_error: "too_long",
    });
    const v1 = creative(3, "2026-12-19T01:00:00Z");
    expect(await staging.upsertMany([ready, failed, v1])).toBe(3);

    const rows = await pool.query(
      `SELECT video_facts_status, video_facts_error, video_facts FROM creative_enrichment_staging
       WHERE ${OWN} ORDER BY asset_id`,
    );
    expect(rows.rows).toEqual([
      { video_facts_status: "ready", video_facts_error: null, video_facts: facts },
      { video_facts_status: "failed", video_facts_error: "too_long", video_facts: null },
      { video_facts_status: null, video_facts_error: null, video_facts: null },
    ]);

    const pending = withFacts(creative(1, "2026-12-19T02:00:00Z"), {});
    expect(await staging.upsertMany([pending])).toBe(1);
    const updated = await pool.query(
      "SELECT video_facts_status, video_facts FROM creative_enrichment_staging WHERE asset_id = $1",
      [ready.asset_id],
    );
    expect(updated.rows[0]).toEqual({ video_facts_status: "pending", video_facts: null });
  });

  it("keeps the newest of two versions of the same asset inside one page", async () => {
    const a = creative(1, "2026-12-13T05:00:00Z", { original_name: "b.mp4" });
    const b = creative(1, "2026-12-13T01:00:00Z", { original_name: "a.mp4" });
    expect(await staging.upsertMany([a, b])).toBe(1);
    const row = await pool.query(`SELECT original_name FROM creative_enrichment_staging WHERE ${OWN}`);
    expect(row.rows[0]).toEqual({ original_name: "b.mp4" });
  });

  it("keeps one open enrichment_down alert however often it is raised, and resolves it", async () => {
    await alerts.raise();
    await alerts.raise();
    const open = await pool.query("SELECT status FROM data_health_alerts WHERE kind = 'enrichment_down'");
    expect(open.rows).toEqual([{ status: "open" }]);

    await alerts.resolve();
    await alerts.resolve();
    const resolved = await pool.query(
      "SELECT status, resolved_at FROM data_health_alerts WHERE kind = 'enrichment_down'",
    );
    expect(resolved.rows).toHaveLength(1);
    expect(resolved.rows[0]).toMatchObject({ status: "resolved" });

    await alerts.raise();
    const again = await pool.query(
      "SELECT status FROM data_health_alerts WHERE kind = 'enrichment_down' ORDER BY created_at",
    );
    expect(again.rows).toEqual([{ status: "resolved" }, { status: "open" }]);
  });
});
