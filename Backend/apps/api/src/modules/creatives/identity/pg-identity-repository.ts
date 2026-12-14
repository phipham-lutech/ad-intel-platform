import type {
  CreativeIdentityRepository,
  CreativeIdentityView,
  IdentityAttribute,
  IdentityMedia,
  LinkSource,
  MediaKind,
  MergeInput,
  MergeResult,
  SplitInput,
  SplitResult,
} from "./identity.types";
import type { AppScope } from "../../iam/rbac/app-scope";
import type { Pool, PoolClient } from "pg";

// Same key as the pHash linker in apps/workers (creative-identity/pg-identity-store.ts): a manual decision and an
// automatic link never interleave.
const IDENTITY_LOCK_KEY = 7_210_001;
const FK_VIOLATION = "23503";
const MANUAL_CONFIDENCE = "1.000";

// Same rule as the workers' Creative Identity: the oldest Ad that shows the media and has a name of its own, else the
// platform's media id. Ad ids are numeric, so the shorter id is the older one.
const MEDIA_DISPLAY_NAME_SQL = `COALESCE(
  (SELECT a.name FROM ads a
    WHERE a.platform_media_id = pm.id AND a.name <> '' AND a.name <> a.external_id
    ORDER BY length(a.external_id), a.external_id LIMIT 1),
  pm.external_ref)`;

interface MediaRow {
  id: string;
  platform_code: string;
  ad_account_id: string;
  external_ref: string;
  kind: MediaKind;
  thumbnail_url: string | null;
  link_source: LinkSource | null;
  link_confidence: string | null;
}

interface AttributeRow {
  attribute: string;
  value: string;
  source: IdentityAttribute["source"];
  confidence: string;
}

function isForeignKeyViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === FK_VIOLATION;
}

export class PgCreativeIdentityRepository implements CreativeIdentityRepository {
  constructor(private readonly pool: Pool) {}

  async merge(scope: AppScope, input: MergeInput): Promise<MergeResult> {
    return this.inTransaction(async (client) => {
      const requested = [input.targetId, ...input.sourceIds];
      if ((await this.visible(client, scope, requested)).length !== requested.length) return { status: "not_found" };

      const moved = await client.query<{ id: string }>(
        "SELECT id FROM platform_media WHERE creative_id = ANY($1::uuid[]) ORDER BY created_at, id",
        [input.sourceIds],
      );
      const movedIds = moved.rows.map((row) => row.id);
      await this.relink(client, movedIds, input.targetId, input.actorId);
      await client.query(
        `INSERT INTO creative_attributes
           (creative_id, attribute, source, value, confidence, naming_version_id, decided_by, updated_at)
         SELECT $1, attribute, source, value, confidence, naming_version_id, decided_by, updated_at
           FROM creative_attributes WHERE creative_id = ANY($2::uuid[])
         ON CONFLICT (creative_id, attribute, source) DO NOTHING`,
        [input.targetId, input.sourceIds],
      );
      const removed: string[] = [];
      const retained: string[] = [];
      for (const sourceId of input.sourceIds) {
        // Facts and rollups keep pointing at a Creative until data-core re-attributes them, so one that is still
        // referenced stays behind as an empty Creative instead of failing the merge.
        ((await this.deleteIfUnreferenced(client, sourceId)) ? removed : retained).push(sourceId);
      }
      return {
        status: "ok",
        creative: await this.view(client, input.targetId),
        movedMediaIds: movedIds,
        removedCreativeIds: removed,
        retainedCreativeIds: retained,
      };
    });
  }

  async split(scope: AppScope, input: SplitInput): Promise<SplitResult> {
    return this.inTransaction(async (client): Promise<SplitResult> => {
      if ((await this.visible(client, scope, [input.creativeId])).length !== 1) return { status: "not_found" };

      const owned = await client.query<{ id: string; display_name: string }>(
        `SELECT pm.id, ${MEDIA_DISPLAY_NAME_SQL} AS display_name
           FROM platform_media pm WHERE pm.creative_id = $1 ORDER BY pm.created_at, pm.id`,
        [input.creativeId],
      );
      const ownedIds = new Set(owned.rows.map((row) => row.id));
      const foreign = input.platformMediaIds.filter((id) => !ownedIds.has(id));
      if (foreign.length > 0) return { status: "media_not_in_creative", mediaIds: foreign };
      if (owned.rows.length === input.platformMediaIds.length) return { status: "would_empty_creative" };

      const moving = new Set(input.platformMediaIds);
      const first = owned.rows.find((row) => moving.has(row.id));
      const created = await client.query<{ id: string }>(
        "INSERT INTO creatives (display_name) VALUES ($1) RETURNING id",
        [first?.display_name ?? "split creative"],
      );
      const newId = created.rows[0]?.id;
      if (newId === undefined) throw new Error("creative insert returned no row");
      await this.relink(client, input.platformMediaIds, newId, input.actorId);
      return { status: "ok", creative: await this.view(client, newId), fromCreativeId: input.creativeId };
    });
  }

  private async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [IDENTITY_LOCK_KEY]);
      const value = await work(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  // Creatives that exist and that the scope covers entirely: at least one of their Platform Media runs in a Campaign
  // of an allowed App and none runs in a Campaign of another App or of no App.
  private async visible(client: PoolClient, scope: AppScope, ids: string[]): Promise<string[]> {
    if (scope.isAll) {
      const all = await client.query<{ id: string }>("SELECT id FROM creatives WHERE id = ANY($1::uuid[])", [ids]);
      return all.rows.map((row) => row.id);
    }
    const allowed = scope.toSql("c.app_id", 2);
    const result = await client.query<{ id: string }>(
      `SELECT cr.id FROM creatives cr
        WHERE cr.id = ANY($1::uuid[])
          AND EXISTS (
            SELECT 1 FROM platform_media pm
              JOIN ads a ON a.platform_media_id = pm.id
              JOIN campaigns c ON c.id = a.campaign_id
             WHERE pm.creative_id = cr.id AND ${allowed.clause})
          AND NOT EXISTS (
            SELECT 1 FROM platform_media pm
              JOIN ads a ON a.platform_media_id = pm.id
              JOIN campaigns c ON c.id = a.campaign_id
             WHERE pm.creative_id = cr.id AND (c.app_id IS NULL OR NOT (${allowed.clause})))`,
      [ids, ...allowed.params],
    );
    return result.rows.map((row) => row.id);
  }

  // The operator's decision replaces whatever link the Platform Media had and is final: the pHash linker skips it.
  private async relink(client: PoolClient, mediaIds: string[], creativeId: string, actorId: string): Promise<void> {
    if (mediaIds.length === 0) return;
    await client.query("DELETE FROM creative_links WHERE platform_media_id = ANY($1::uuid[])", [mediaIds]);
    await client.query(
      `INSERT INTO creative_links (creative_id, platform_media_id, source, confidence, decided_by)
       SELECT $1, id, 'manual', $2, $3 FROM unnest($4::uuid[]) AS id`,
      [creativeId, MANUAL_CONFIDENCE, actorId, mediaIds],
    );
    await client.query("UPDATE platform_media SET creative_id = $1 WHERE id = ANY($2::uuid[])", [creativeId, mediaIds]);
  }

  private async deleteIfUnreferenced(client: PoolClient, creativeId: string): Promise<boolean> {
    await client.query("SAVEPOINT drop_creative");
    try {
      await client.query("DELETE FROM creatives WHERE id = $1", [creativeId]);
      await client.query("RELEASE SAVEPOINT drop_creative");
      return true;
    } catch (error) {
      if (!isForeignKeyViolation(error)) throw error;
      await client.query("ROLLBACK TO SAVEPOINT drop_creative");
      return false;
    }
  }

  private async view(client: PoolClient, creativeId: string): Promise<CreativeIdentityView> {
    const creative = await client.query<{ display_name: string }>("SELECT display_name FROM creatives WHERE id = $1", [
      creativeId,
    ]);
    const media = await client.query<MediaRow>(
      `SELECT pm.id, pm.platform_code, pm.ad_account_id, pm.external_ref, pm.kind, pm.thumbnail_url,
              cl.source AS link_source, cl.confidence::text AS link_confidence
         FROM platform_media pm
         LEFT JOIN creative_links cl ON cl.platform_media_id = pm.id AND cl.creative_id = pm.creative_id
        WHERE pm.creative_id = $1
        ORDER BY pm.created_at, pm.id`,
      [creativeId],
    );
    const attributes = await client.query<AttributeRow>(
      `SELECT attribute, value, source, confidence::text AS confidence
         FROM creative_attributes_effective WHERE creative_id = $1 ORDER BY attribute`,
      [creativeId],
    );
    return {
      id: creativeId,
      displayName: creative.rows[0]?.display_name ?? "",
      media: media.rows.map((row): IdentityMedia => ({
        id: row.id,
        platform: row.platform_code,
        adAccountId: row.ad_account_id,
        externalRef: row.external_ref,
        kind: row.kind,
        thumbnailUrl: row.thumbnail_url,
        linkSource: row.link_source ?? "manual",
        linkConfidence: row.link_confidence ?? MANUAL_CONFIDENCE,
      })),
      attributes: attributes.rows.map((row) => ({
        attribute: row.attribute,
        value: row.value,
        source: row.source,
        confidence: row.confidence,
      })),
    };
  }
}
