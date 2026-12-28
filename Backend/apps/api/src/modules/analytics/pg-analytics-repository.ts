import { scopedQuery } from "../iam/rbac/scoped-query";

import type {
  AnalyticsReadRepository,
  AttributeSource,
  CampaignHeader,
  CreativeAttributeRow,
  CreativeFacts,
  FormulaWeights,
  MediaKind,
  RecommendationHeader,
} from "./analytics.repository";
import type { AppScope } from "../iam/rbac/app-scope";
import type { Queryable } from "../iam/rbac/scoped-query";

interface IdRow {
  id: string;
}

interface AppNameRow extends IdRow {
  name: string;
}

interface CampaignRow extends IdRow {
  ad_account_id: string;
  external_id: string;
  app_id: string;
}

interface RecommendationRow extends IdRow {
  verdict: RecommendationHeader["verdict"];
  status: RecommendationHeader["status"];
}

interface CreativeRow extends IdRow {
  kind: MediaKind | null;
  thumbnail_url: string | null;
}

interface AttributeRow {
  creative_id: string;
  attribute: string;
  value: string;
  source: AttributeSource;
  confidence: string;
}

// The media are picked by a UNION of two index lookups: an OR over both tables reads the whole of platform_media.
const CREATIVE_IN_SCOPE_SQL =
  "SELECT c.id FROM creatives c WHERE c.id = $1 AND EXISTS (" +
  " SELECT 1 FROM (SELECT pm.id FROM platform_media pm WHERE pm.creative_id = $1" +
  "   UNION SELECT cl.platform_media_id FROM creative_links cl WHERE cl.creative_id = $1) media" +
  " JOIN ads a ON a.platform_media_id = media.id JOIN campaigns ca ON ca.id = a.campaign_id" +
  " WHERE {app_scope})";

// The ids in one lookup come from a page data-core already scoped, so the creative queries filter by id only.
export class PgAnalyticsReadRepository implements AnalyticsReadRepository {
  constructor(private readonly db: Queryable) {}

  async allAppIds(): Promise<string[]> {
    const result = await this.db.query<IdRow>("SELECT id FROM apps ORDER BY id", []);
    return result.rows.map((row) => row.id);
  }

  async appNames(appIds: readonly string[]): Promise<Map<string, string>> {
    if (appIds.length === 0) return new Map();
    const result = await this.db.query<AppNameRow>("SELECT id, name FROM apps WHERE id = ANY($1::uuid[])", [
      [...appIds],
    ]);
    return new Map(result.rows.map((row) => [row.id, row.name]));
  }

  async findCampaign(scope: AppScope, campaignId: string): Promise<CampaignHeader | null> {
    const rows = await scopedQuery<CampaignRow>(
      this.db,
      scope,
      "c.app_id",
      "SELECT c.id, c.ad_account_id, c.external_id, c.app_id FROM campaigns c" +
        " WHERE c.id = $1 AND c.app_id IS NOT NULL AND {app_scope}",
      [campaignId],
    );
    const row = rows[0];
    return row ? { id: row.id, adAccountId: row.ad_account_id, externalId: row.external_id, appId: row.app_id } : null;
  }

  async creativeVisible(scope: AppScope, creativeId: string): Promise<boolean> {
    const rows = await scopedQuery<IdRow>(this.db, scope, "ca.app_id", CREATIVE_IN_SCOPE_SQL, [creativeId]);
    return rows.length > 0;
  }

  async latestCampaignRecommendation(campaignId: string): Promise<RecommendationHeader | null> {
    const result = await this.db.query<RecommendationRow>(
      "SELECT r.id, r.verdict, r.status FROM recommendations r JOIN evaluations e ON e.id = r.evaluation_id" +
        " WHERE e.level = 'campaign' AND e.subject_id = $1 ORDER BY r.created_at DESC, r.id DESC LIMIT 1",
      [campaignId],
    );
    const row = result.rows[0];
    return row ? { id: row.id, verdict: row.verdict, status: row.status } : null;
  }

  async formulaWeights(formulaVersionId: string): Promise<FormulaWeights | null> {
    const result = await this.db.query<FormulaWeights>(
      "SELECT weights ->> 'rev' AS rev, weights ->> 'acq' AS acq, weights ->> 'conv' AS conv," +
        " weights ->> 'ret' AS ret, weights ->> 'stab' AS stab, weights ->> 'trust' AS trust" +
        " FROM formula_versions WHERE id = $1",
      [formulaVersionId],
    );
    return result.rows[0] ?? null;
  }

  async creativeFacts(creativeIds: readonly string[]): Promise<Map<string, CreativeFacts>> {
    if (creativeIds.length === 0) return new Map();
    const ids = [...creativeIds];
    const [creatives, attributes] = await Promise.all([
      this.db.query<CreativeRow>(
        "SELECT c.id," +
          " (SELECT pm.kind FROM platform_media pm WHERE pm.creative_id = c.id" +
          "  ORDER BY CASE pm.kind WHEN 'video' THEN 1 WHEN 'image' THEN 2 ELSE 3 END, pm.created_at, pm.id LIMIT 1)" +
          " AS kind," +
          " (SELECT pm.thumbnail_url FROM platform_media pm" +
          "  WHERE pm.creative_id = c.id AND pm.thumbnail_url IS NOT NULL" +
          "  ORDER BY pm.created_at, pm.id LIMIT 1) AS thumbnail_url" +
          " FROM creatives c WHERE c.id = ANY($1::uuid[])",
        [ids],
      ),
      this.db.query<AttributeRow>(
        "SELECT creative_id, attribute, value, source, confidence::text AS confidence" +
          " FROM creative_attributes_effective WHERE creative_id = ANY($1::uuid[]) ORDER BY creative_id, attribute",
        [ids],
      ),
    ]);
    const facts = new Map<string, CreativeFacts>(
      creatives.rows.map((row) => [row.id, { kind: row.kind, thumbnailUrl: row.thumbnail_url, attributes: [] }]),
    );
    for (const row of attributes.rows) {
      const entry: CreativeAttributeRow = {
        attribute: row.attribute,
        value: row.value,
        source: row.source,
        confidence: row.confidence,
      };
      facts.get(row.creative_id)?.attributes.push(entry);
    }
    return facts;
  }
}
