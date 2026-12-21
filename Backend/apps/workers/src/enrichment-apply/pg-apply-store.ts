import { enrichmentCreativesV1 } from "@adintel/contracts";

import { PLATFORM_CODES, refKey } from "./refs";
import { IDENTITY_LOCK_KEY } from "../creative-identity/pg-identity-store";

import type { AdRef, PlatformRef } from "./refs";
import type {
  ApplyTransaction,
  AttributeEntry,
  EnrichmentApplyStore,
  LinkSource,
  MediaState,
  ResolvedRef,
  StagedEnrichment,
  StagingCursor,
} from "./types";
import type { AttributeCatalog, CreativeAttribute } from "@adintel/shared";
import type { Pool, PoolClient } from "pg";

const MEDIA_STATE_COLUMNS = `
  pm.id AS media_id, pm.creative_id, c.created_at AS creative_created_at,
  (SELECT cl.source FROM creative_links cl
    WHERE cl.platform_media_id = pm.id
    ORDER BY CASE cl.source WHEN 'manual' THEN 0 WHEN 'enrichment' THEN 1 ELSE 2 END
    LIMIT 1) AS link_source,
  (SELECT ces.asset_id::text FROM creative_enrichment_staging ces
    WHERE ces.creative_id = pm.creative_id) AS creative_owner`;

const BY_PLATFORM_REFS_SQL = `
  SELECT ref.platform_code, ref.account_external_id, ref.external_ref, ${MEDIA_STATE_COLUMNS}
    FROM unnest($1::text[], $2::text[], $3::text[]) AS ref (platform_code, account_external_id, external_ref)
    JOIN ad_accounts aa ON aa.platform_code = ref.platform_code AND aa.external_id = ref.account_external_id
    JOIN platform_media pm ON pm.ad_account_id = aa.id AND pm.platform_code = ref.platform_code
                          AND pm.external_ref = ref.external_ref
    LEFT JOIN creatives c ON c.id = pm.creative_id`;

const BY_AD_REFS_SQL = `
  SELECT ref.platform_code, ref.account_external_id, ref.external_ref, ${MEDIA_STATE_COLUMNS}
    FROM unnest($1::text[], $2::text[], $3::text[]) AS ref (platform_code, account_external_id, external_ref)
    JOIN ad_accounts aa ON aa.platform_code = ref.platform_code AND aa.external_id = ref.account_external_id
    JOIN campaigns ca ON ca.ad_account_id = aa.id AND ca.platform_code = ref.platform_code
    JOIN ads a ON a.campaign_id = ca.id AND a.external_id = ref.external_ref
    JOIN platform_media pm ON pm.id = a.platform_media_id
    LEFT JOIN creatives c ON c.id = pm.creative_id`;

// A row is fresh while the version it carries was never attempted; fresh rows sort before due retries.
const LIST_DUE_SQL = `
  SELECT s.asset_id::text AS asset_id, s.sha256, s.original_name, s.mime_type, s.source_updated_at,
         s.source_updated_at::text AS version, s.naming, s.media, s.analysis, s.platform_refs, s.ad_refs,
         s.fetched_at, s.creative_id::text AS creative_id, s.retry
    FROM (SELECT staging.*, attempted_version IS NOT DISTINCT FROM source_updated_at AS retry
            FROM creative_enrichment_staging staging
           WHERE applied_at IS NULL) s
   WHERE (NOT s.retry OR s.retry_at IS NULL OR s.retry_at <= $4)
     AND ($1::timestamptz IS NULL
          OR (s.retry, s.source_updated_at, s.asset_id) > ($5::boolean, $1::timestamptz, $2::uuid))
   ORDER BY s.retry, s.source_updated_at, s.asset_id
   LIMIT $3`;

const CATALOG_SQL =
  "SELECT attribute, value FROM creative_attribute_values WHERE status = 'active' ORDER BY attribute, value";

const DROP_OTHER_ATTRIBUTES_SQL = `
  DELETE FROM creative_attributes
   WHERE creative_id = $1 AND source = 'enrichment' AND attribute <> ALL($2::text[])`;

const WRITE_ATTRIBUTES_SQL = `
  INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
  SELECT $1::uuid, entry.attribute, 'enrichment', entry.value, entry.confidence
    FROM unnest($2::text[], $3::text[], $4::numeric[]) AS entry (attribute, value, confidence)
  ON CONFLICT (creative_id, attribute, source)
  DO UPDATE SET value = EXCLUDED.value, confidence = EXCLUDED.confidence, updated_at = now()`;

interface MediaStateRow {
  platform_code: string;
  account_external_id: string;
  external_ref: string;
  media_id: string;
  creative_id: string | null;
  creative_created_at: Date | null;
  link_source: LinkSource | null;
  creative_owner: string | null;
}

interface StagingRow {
  asset_id: string;
  sha256: string;
  original_name: string;
  mime_type: string;
  source_updated_at: Date;
  version: string;
  naming: unknown;
  media: unknown;
  analysis: unknown;
  platform_refs: unknown;
  ad_refs: unknown;
  fetched_at: Date;
  creative_id: string | null;
  retry: boolean;
}

function toResolved(rows: readonly MediaStateRow[]): ResolvedRef[] {
  return rows.map((row) => {
    const media: MediaState = {
      mediaId: row.media_id,
      creativeId: row.creative_id,
      linkSource: row.link_source,
      creativeCreatedAt: row.creative_created_at,
      creativeOwner: row.creative_owner,
    };
    return { key: refKey(row.platform_code, row.account_external_id, row.external_ref), media };
  });
}

function isForeignKeyViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23503";
}

class PgApplyTransaction implements ApplyTransaction {
  constructor(private readonly client: PoolClient) {}

  async findMediaByPlatformRefs(refs: readonly PlatformRef[]): Promise<ResolvedRef[]> {
    if (refs.length === 0) return [];
    const result = await this.client.query<MediaStateRow>(BY_PLATFORM_REFS_SQL, [
      refs.map((ref) => PLATFORM_CODES[ref.platform]),
      refs.map((ref) => ref.ad_account_external_id),
      refs.map((ref) => ref.external_ref),
    ]);
    return toResolved(result.rows);
  }

  async findMediaByAdRefs(refs: readonly AdRef[]): Promise<ResolvedRef[]> {
    if (refs.length === 0) return [];
    const result = await this.client.query<MediaStateRow>(BY_AD_REFS_SQL, [
      refs.map((ref) => PLATFORM_CODES[ref.platform]),
      refs.map((ref) => ref.ad_account_external_id),
      refs.map((ref) => ref.external_ad_id),
    ]);
    return toResolved(result.rows);
  }

  async createCreative(displayName: string): Promise<string> {
    const result = await this.client.query<{ id: string }>(
      "INSERT INTO creatives (display_name) VALUES ($1) RETURNING id",
      [displayName],
    );
    const row = result.rows[0];
    if (!row) throw new Error("creative insert returned no row");
    return row.id;
  }

  async linkMedia(mediaId: string, creativeId: string, confidence: string): Promise<void> {
    await this.client.query(
      "DELETE FROM creative_links WHERE platform_media_id = $1 AND source IN ('enrichment', 'phash')",
      [mediaId],
    );
    await this.client.query(
      `INSERT INTO creative_links (creative_id, platform_media_id, source, confidence)
       VALUES ($1, $2, 'enrichment', $3)
       ON CONFLICT (creative_id, platform_media_id)
       DO UPDATE SET source = 'enrichment', confidence = EXCLUDED.confidence`,
      [creativeId, mediaId, confidence],
    );
    await this.client.query("UPDATE platform_media SET creative_id = $2 WHERE id = $1", [mediaId, creativeId]);
  }

  async replaceAttributes(creativeId: string, entries: readonly AttributeEntry[]): Promise<void> {
    await this.client.query(DROP_OTHER_ATTRIBUTES_SQL, [creativeId, entries.map((entry) => entry.attribute)]);
    if (entries.length === 0) return;
    await this.client.query(WRITE_ATTRIBUTES_SQL, [
      creativeId,
      entries.map((entry) => entry.attribute),
      entries.map((entry) => entry.value),
      entries.map((entry) => entry.confidence),
    ]);
  }

  async releaseIfEmpty(creativeId: string): Promise<void> {
    await this.client.query("SAVEPOINT release_creative");
    try {
      await this.client.query(
        `DELETE FROM creatives c
          WHERE c.id = $1
            AND NOT EXISTS (SELECT 1 FROM platform_media pm WHERE pm.creative_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM creative_links cl WHERE cl.creative_id = c.id)
            AND NOT EXISTS (SELECT 1 FROM creative_attributes ca WHERE ca.creative_id = c.id)`,
        [creativeId],
      );
      await this.client.query("RELEASE SAVEPOINT release_creative");
    } catch (error) {
      if (!isForeignKeyViolation(error)) throw error;
      await this.client.query("ROLLBACK TO SAVEPOINT release_creative");
    }
  }

  async markApplied(assetId: string, version: string): Promise<boolean> {
    const result = await this.client.query(
      `UPDATE creative_enrichment_staging SET applied_at = now()
        WHERE asset_id = $1::uuid AND source_updated_at = $2::timestamptz AND applied_at IS NULL`,
      [assetId, version],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async claimCreative(assetId: string, creativeId: string): Promise<void> {
    await this.client.query("UPDATE creative_enrichment_staging SET creative_id = $2 WHERE asset_id = $1::uuid", [
      assetId,
      creativeId,
    ]);
  }

  async deferRetry(assetId: string, version: string, retryAt: Date): Promise<void> {
    await this.client.query(
      `UPDATE creative_enrichment_staging SET attempted_version = source_updated_at, retry_at = $3
        WHERE asset_id = $1::uuid AND source_updated_at = $2::timestamptz AND applied_at IS NULL`,
      [assetId, version, retryAt],
    );
  }
}

// The video facts staged with the asset are not read: ad-intel analyzes the videos itself (job video-facts).
function toStaged(row: StagingRow): StagedEnrichment | null {
  const parsed = enrichmentCreativesV1.EnrichmentCreative.safeParse({
    asset_id: row.asset_id,
    sha256: row.sha256,
    original_name: row.original_name,
    mime_type: row.mime_type,
    updated_at: row.source_updated_at.toISOString(),
    naming: row.naming,
    media: row.media,
    analysis: row.analysis,
    platform_refs: row.platform_refs,
    ad_refs: row.ad_refs,
  });
  if (!parsed.success) return null;
  return {
    creative: parsed.data,
    version: row.version,
    fetchedAt: row.fetched_at,
    creativeId: row.creative_id,
    retry: row.retry,
  };
}

export class PgEnrichmentApplyStore implements EnrichmentApplyStore {
  constructor(
    private readonly pool: Pool,
    private readonly onInvalid: (assetId: string) => void = () => undefined,
  ) {}

  // Rows that fail contract validation are reported and passed over, so they never end a run early.
  async listDue(after: StagingCursor | null, limit: number, now: Date): Promise<StagedEnrichment[]> {
    let cursor = after;
    for (;;) {
      const result = await this.pool.query<StagingRow>(LIST_DUE_SQL, [
        cursor?.version ?? null,
        cursor?.assetId ?? null,
        limit,
        now,
        cursor?.retry ?? false,
      ]);
      const last = result.rows.at(-1);
      if (!last) return [];
      const staged: StagedEnrichment[] = [];
      for (const row of result.rows) {
        const item = toStaged(row);
        if (item) staged.push(item);
        else this.onInvalid(row.asset_id);
      }
      if (staged.length > 0 || result.rows.length < limit) return staged;
      cursor = { retry: last.retry, version: last.version, assetId: last.asset_id };
    }
  }

  async loadCatalog(): Promise<AttributeCatalog> {
    const result = await this.pool.query<{ attribute: CreativeAttribute; value: string }>(CATALOG_SQL);
    const catalog: Partial<Record<CreativeAttribute, string[]>> = {};
    for (const row of result.rows) (catalog[row.attribute] ??= []).push(row.value);
    return catalog;
  }

  async transaction<T>(work: (tx: ApplyTransaction) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [IDENTITY_LOCK_KEY]);
      const value = await work(new PgApplyTransaction(client));
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
