import { DETAIL_ATTRIBUTES_SQL, toDetailAttribute } from "./detail-attributes";

import type { CreativeDetailReader, CreativeDetailView, EffectiveAttribute, Plain } from "./attributes.types";
import type { DetailAttributeRow } from "./detail-attributes";
import type { CreativeDetail, MediaKind } from "../../../openapi/contract/evaluation.dto";
import type { CreativeAnalytics } from "../../analytics/creative-analytics.mapper";
import type { AppScope } from "../../iam/rbac/app-scope";
import type { Pool } from "pg";

interface MediaRow {
  id: string;
  platform_code: string;
  ad_account_id: string;
  external_ref: string;
  kind: MediaKind;
  thumbnail_url: string | null;
  link_source: "enrichment" | "phash" | "manual";
  link_confidence: string;
}

const MEDIA_SQL = `
  SELECT pm.id::text AS id, pm.platform_code, pm.ad_account_id::text AS ad_account_id, pm.external_ref, pm.kind,
         pm.thumbnail_url, cl.source AS link_source, cl.confidence::text AS link_confidence
  FROM creative_links cl
  JOIN platform_media pm ON pm.id = cl.platform_media_id
  WHERE cl.creative_id = $1::uuid
  ORDER BY pm.created_at, pm.id`;

// The platform's own preview page of the newest Ad that shows the Creative and has one; Ad ids are numeric, so the
// longer id is the newer one. A page to open, not a media file: the ads token cannot read the video itself.
const PREVIEW_SQL = `
  SELECT a.preview_url
  FROM creative_links cl
  JOIN ads a ON a.platform_media_id = cl.platform_media_id
  WHERE cl.creative_id = $1::uuid AND a.preview_url IS NOT NULL
  ORDER BY length(a.external_id) DESC, a.external_id DESC
  LIMIT 1`;

// The AI attribute analysis of the Creative, once it finished: the short Vietnamese summary the model wrote (prompt
// attrs-v2 onwards) and, in `raw`, the counts and run that were recorded.
const AI_ANALYSIS_SQL = `
  SELECT r.model, to_char(an.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS analyzed_at,
         an.summary,
         jsonb_build_object('prompt_version', an.prompt_version, 'attempts', an.attempts,
           'applied_count', an.applied_count, 'queued_count', an.queued_count,
           'discarded_count', an.discarded_count, 'ai_run_id', an.ai_run_id, 'provider', r.provider,
           'input_tokens', r.input_tokens, 'output_tokens', r.output_tokens, 'cost_usd', r.cost_usd::text) AS raw
  FROM creative_ai_analyses an
  LEFT JOIN ai_runs r ON r.id = an.ai_run_id
  WHERE an.creative_id = $1::uuid AND an.status = 'analyzed'`;

interface AiAnalysisRow {
  model: string | null;
  analyzed_at: string;
  summary: string | null;
  raw: Record<string, unknown>;
}

// The figures of a Creative over the requested range; AnalyticsService (data-core) is the one implementation.
export interface CreativeAnalyticsSource {
  creativeAnalytics(scope: AppScope, creativeId: string, rawQuery: unknown): Promise<CreativeAnalytics>;
}

// Identity, Attributes and the AI analysis come from Postgres here; every figure comes from data-core through
// `analytics`. Evaluations, Score, Label and the Cohort curve of a Creative are not served yet and stay empty.
export class PgCreativeDetailReader implements CreativeDetailReader {
  constructor(
    private readonly pool: Pool,
    private readonly analytics: CreativeAnalyticsSource,
  ) {}

  async read(creativeId: string, view: CreativeDetailView): Promise<Plain<CreativeDetail> | null> {
    const creative = await this.pool.query<{ id: string; display_name: string }>(
      "SELECT id::text AS id, display_name FROM creatives WHERE id = $1::uuid",
      [creativeId],
    );
    const found = creative.rows[0];
    if (found === undefined) return null;
    const [media, attributes, preview, analysis, figures] = await Promise.all([
      this.pool.query<MediaRow>(MEDIA_SQL, [creativeId]),
      this.pool.query<DetailAttributeRow<EffectiveAttribute["attribute"]>>(DETAIL_ATTRIBUTES_SQL, [creativeId]),
      this.pool.query<{ preview_url: string }>(PREVIEW_SQL, [creativeId]),
      this.pool.query<AiAnalysisRow>(AI_ANALYSIS_SQL, [creativeId]),
      this.analytics.creativeAnalytics(view.scope, creativeId, view.query),
    ]);
    const first = media.rows[0];
    const ai = analysis.rows[0];
    return {
      id: found.id,
      display_name: found.display_name,
      kind: first?.kind ?? "image",
      thumbnail_url: media.rows.find((row) => row.thumbnail_url !== null)?.thumbnail_url ?? null,
      platforms: [...new Set(media.rows.map((row) => row.platform_code))],
      ...figures,
      score: null,
      label: null,
      platform_only: true,
      attributes: attributes.rows.map(toDetailAttribute),
      preview_url: preview.rows[0]?.preview_url ?? null,
      // Newest first for the reader; `first` and the platforms above keep the oldest first, as the Creative list does.
      platform_media: media.rows.toReversed().map((row) => ({
        id: row.id,
        platform: row.platform_code,
        ad_account_id: row.ad_account_id,
        external_ref: row.external_ref,
        kind: row.kind,
        thumbnail_url: row.thumbnail_url,
        link_source: row.link_source,
        link_confidence: row.link_confidence,
      })),
      evaluations: [],
      cohort_curve: [],
      velocity: [],
      latest_recommendation: null,
      ai_analysis:
        ai === undefined ? null : { model: ai.model, analyzed_at: ai.analyzed_at, summary: ai.summary, raw: ai.raw },
    };
  }
}
