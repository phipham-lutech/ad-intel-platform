import type { EnrichmentCreative } from "./client";
import type { EnrichmentStagingStore, SqlExecutor } from "./ports";

// jsonb_to_recordset turns a JSON null in `analysis` or `video_facts` into jsonb 'null', so NULLIF restores a SQL
// NULL; a v1 item has no video facts keys at all, which leaves the three columns NULL. A row is only rewritten when Ads
// Management reports a newer updated_at: the boundary items re-fetched through the inclusive updated_since window stay
// untouched and keep their applied_at.
export const UPSERT_STAGING_SQL = `
INSERT INTO creative_enrichment_staging
  (asset_id, sha256, original_name, mime_type, source_updated_at, naming, media, analysis, platform_refs, ad_refs,
   video_facts_status, video_facts_error, video_facts)
SELECT t.asset_id, t.sha256, t.original_name, t.mime_type, t.updated_at, t.naming, t.media,
       NULLIF(t.analysis, 'null'::jsonb), t.platform_refs, t.ad_refs,
       t.video_facts_status, t.video_facts_error, NULLIF(t.video_facts, 'null'::jsonb)
FROM jsonb_to_recordset($1::jsonb) AS t(
  asset_id uuid, sha256 text, original_name text, mime_type text, updated_at timestamptz,
  naming jsonb, media jsonb, analysis jsonb, platform_refs jsonb, ad_refs jsonb,
  video_facts_status text, video_facts_error text, video_facts jsonb)
ON CONFLICT (asset_id) DO UPDATE SET
  sha256 = EXCLUDED.sha256,
  original_name = EXCLUDED.original_name,
  mime_type = EXCLUDED.mime_type,
  source_updated_at = EXCLUDED.source_updated_at,
  naming = EXCLUDED.naming,
  media = EXCLUDED.media,
  analysis = EXCLUDED.analysis,
  platform_refs = EXCLUDED.platform_refs,
  ad_refs = EXCLUDED.ad_refs,
  video_facts_status = EXCLUDED.video_facts_status,
  video_facts_error = EXCLUDED.video_facts_error,
  video_facts = EXCLUDED.video_facts,
  fetched_at = now(),
  applied_at = NULL
WHERE creative_enrichment_staging.source_updated_at < EXCLUDED.source_updated_at
RETURNING asset_id::text AS asset_id`;

function newestPerAsset(items: readonly EnrichmentCreative[]): EnrichmentCreative[] {
  const latest = new Map<string, EnrichmentCreative>();
  for (const item of items) {
    const known = latest.get(item.asset_id);
    if (!known || Date.parse(item.updated_at) >= Date.parse(known.updated_at)) {
      latest.set(item.asset_id, item);
    }
  }
  return [...latest.values()];
}

export class SqlEnrichmentStagingStore implements EnrichmentStagingStore {
  constructor(private readonly executor: SqlExecutor) {}

  async upsertMany(items: readonly EnrichmentCreative[]): Promise<number> {
    if (items.length === 0) {
      return 0;
    }
    const result = await this.executor.query(UPSERT_STAGING_SQL, [JSON.stringify(newestPerAsset(items))]);
    return result.rows.length;
  }
}

export class MemoryEnrichmentStagingStore implements EnrichmentStagingStore {
  readonly rows = new Map<string, EnrichmentCreative>();

  upsertMany(items: readonly EnrichmentCreative[]): Promise<number> {
    let changed = 0;
    for (const item of newestPerAsset(items)) {
      const known = this.rows.get(item.asset_id);
      if (!known || Date.parse(known.updated_at) < Date.parse(item.updated_at)) {
        this.rows.set(item.asset_id, item);
        changed += 1;
      }
    }
    return Promise.resolve(changed);
  }
}
