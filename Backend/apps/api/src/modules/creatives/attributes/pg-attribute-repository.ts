import { checkConvention } from "@adintel/shared";
import { Logger } from "@nestjs/common";

import { scopedQuery } from "../../iam/rbac/scoped-query";

import type {
  AttributeEntry,
  AttributeRepository,
  EffectiveAttribute,
  NamingContext,
  QueueFilter,
  QueueItem,
} from "./attributes.types";
import type { AppScope } from "../../iam/rbac/app-scope";
import type { Pool } from "pg";

// A Platform Media belongs to a Creative by its own creative_id or by a link. Both reads below take the two as a UNION
// of index lookups: an OR over both tables reads the whole of platform_media.
const VISIBLE_IN_SCOPE_SQL = `
  SELECT 1 FROM creatives c
  WHERE c.id = $1::uuid
    AND EXISTS (
      SELECT 1
      FROM (
        SELECT pm.id FROM platform_media pm WHERE pm.creative_id = $1::uuid
        UNION
        SELECT cl.platform_media_id FROM creative_links cl WHERE cl.creative_id = $1::uuid
      ) media
      JOIN ads a ON a.platform_media_id = media.id
      JOIN campaigns ca ON ca.id = a.campaign_id
      WHERE {app_scope}
    )`;

const EFFECTIVE_SQL = `
  SELECT attribute, value, source, confidence::text AS confidence
  FROM creative_attributes_effective
  WHERE creative_id = $1::uuid
  ORDER BY attribute`;

const UPSERT_MANUAL_SQL = `
  INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, decided_by, updated_at)
  SELECT $1::uuid, entry.attribute, 'manual', entry.value, 1, $4::uuid, now()
  FROM unnest($2::text[], $3::text[]) AS entry (attribute, value)
  ON CONFLICT (creative_id, attribute, source)
  DO UPDATE SET value = EXCLUDED.value, confidence = 1, decided_by = EXCLUDED.decided_by, updated_at = now()`;

// A naming row without a version was read from a ratio token by the workers, not split by a convention: it never
// counts as "already parsed" and a convention value replaces it.
const HAS_NAMING_SQL = `
  SELECT 1 FROM creative_attributes
  WHERE creative_id = $1::uuid AND source = 'naming' AND naming_version_id IS NOT NULL LIMIT 1`;

const WRITE_NAMING_SQL = `
  INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence, naming_version_id)
  SELECT $1::uuid, entry.attribute, 'naming', entry.value, 1, $2::uuid
  FROM unnest($3::text[], $4::text[]) AS entry (attribute, value)
  ON CONFLICT (creative_id, attribute, source) DO UPDATE
    SET value = EXCLUDED.value, confidence = 1, naming_version_id = EXCLUDED.naming_version_id, updated_at = now()
    WHERE creative_attributes.naming_version_id IS NULL`;

const CONVENTIONS_SQL = `
  SELECT nc.id::text AS id, nc.fields
  FROM naming_conventions nc
  WHERE nc.status = 'active'
    AND nc.ad_account_id IN (
      SELECT pm.ad_account_id FROM platform_media pm WHERE pm.creative_id = $1::uuid
      UNION
      SELECT pm.ad_account_id
      FROM creative_links cl JOIN platform_media pm ON pm.id = cl.platform_media_id
      WHERE cl.creative_id = $1::uuid
    )
  ORDER BY nc.ad_account_id`;

const QUEUE_SQL = `
  SELECT c.id::text AS creative_id, c.display_name
  FROM creatives c
  WHERE NOT EXISTS (
      SELECT 1 FROM creative_attributes ca
      WHERE ca.creative_id = c.id AND (NOT $4::boolean OR (ca.source = 'naming' AND ca.naming_version_id IS NOT NULL))
    )
    AND ($1::uuid IS NULL OR c.id > $1::uuid)
    AND ($2::uuid IS NULL OR c.id IN (
      SELECT pm.creative_id FROM platform_media pm WHERE pm.ad_account_id = $2::uuid AND pm.creative_id IS NOT NULL
      UNION
      SELECT cl.creative_id
      FROM platform_media pm JOIN creative_links cl ON cl.platform_media_id = pm.id
      WHERE pm.ad_account_id = $2::uuid
    ))
  ORDER BY c.id
  LIMIT $3`;

interface ConventionRow {
  id: string;
  fields: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// naming_conventions.fields is jsonb; this module stores { separator, fields: [{ attribute, position }] } in it.
export function readStoredSpec(stored: unknown): ReturnType<typeof checkConvention> {
  if (!isRecord(stored) || typeof stored.separator !== "string" || !Array.isArray(stored.fields)) {
    return { ok: false, issues: [{ code: "NO_FIELDS" }] };
  }
  const fields = stored.fields.flatMap((field: unknown) =>
    isRecord(field) && typeof field.attribute === "string" && typeof field.position === "number"
      ? [{ attribute: field.attribute, position: field.position }]
      : [],
  );
  return checkConvention({ separator: stored.separator, fields });
}

export class PgAttributeRepository implements AttributeRepository {
  private readonly logger = new Logger(PgAttributeRepository.name);

  constructor(private readonly pool: Pool) {}

  async creativeVisible(creativeId: string, scope: AppScope): Promise<boolean> {
    if (scope.isAll) {
      const result = await this.pool.query("SELECT 1 FROM creatives WHERE id = $1::uuid", [creativeId]);
      return result.rows.length > 0;
    }
    const rows = await scopedQuery(this.pool, scope, "ca.app_id", VISIBLE_IN_SCOPE_SQL, [creativeId]);
    return rows.length > 0;
  }

  async listEffective(creativeId: string): Promise<EffectiveAttribute[]> {
    const result = await this.pool.query<EffectiveAttribute>(EFFECTIVE_SQL, [creativeId]);
    return result.rows;
  }

  async upsertManual(creativeId: string, entries: readonly AttributeEntry[], userId: string): Promise<void> {
    await this.pool.query(UPSERT_MANUAL_SQL, [
      creativeId,
      entries.map((entry) => entry.attribute),
      entries.map((entry) => entry.value),
      userId,
    ]);
  }

  async hasNamingAttributes(creativeId: string): Promise<boolean> {
    const result = await this.pool.query(HAS_NAMING_SQL, [creativeId]);
    return result.rows.length > 0;
  }

  async namingContext(creativeId: string): Promise<NamingContext | null> {
    const creative = await this.pool.query<{ display_name: string }>(
      "SELECT display_name FROM creatives WHERE id = $1::uuid",
      [creativeId],
    );
    const found = creative.rows[0];
    if (found === undefined) return null;
    const rows = await this.pool.query<ConventionRow>(CONVENTIONS_SQL, [creativeId]);
    const conventions = rows.rows.flatMap((row) => {
      const spec = readStoredSpec(row.fields);
      if (spec.ok) return [{ id: row.id, spec: spec.spec }];
      this.logger.warn(`naming convention ${row.id} has an unreadable definition and is skipped`);
      return [];
    });
    return { displayName: found.display_name, conventions };
  }

  // The creatives row lock serializes naming writes per creative; the check after the lock sees rows committed by
  // a run that held it before, so two versions never land on one creative.
  async writeNaming(creativeId: string, versionId: string, entries: readonly AttributeEntry[]): Promise<boolean> {
    if (entries.length === 0) return false;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT 1 FROM creatives WHERE id = $1::uuid FOR UPDATE", [creativeId]);
      const existing = await client.query(HAS_NAMING_SQL, [creativeId]);
      if (existing.rows.length > 0) {
        await client.query("ROLLBACK");
        return false;
      }
      await client.query(WRITE_NAMING_SQL, [
        creativeId,
        versionId,
        entries.map((entry) => entry.attribute),
        entries.map((entry) => entry.value),
      ]);
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async listUnattributed(filter: QueueFilter): Promise<QueueItem[]> {
    const result = await this.pool.query<{ creative_id: string; display_name: string }>(QUEUE_SQL, [
      filter.afterId ?? null,
      filter.adAccountId ?? null,
      filter.limit,
      filter.withoutNaming === true,
    ]);
    return result.rows.map((row) => ({ creativeId: row.creative_id, displayName: row.display_name }));
  }
}
