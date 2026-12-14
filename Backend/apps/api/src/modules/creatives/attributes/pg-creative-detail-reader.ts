import type { CreativeDetailReader, EffectiveAttribute, Plain } from "./attributes.types";
import type { CreativeDetail, MediaKind } from "../../../openapi/contract/evaluation.dto";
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

const PENDING = { value: null, pending: true } as const;

// Identity and Attribute part of a Creative detail. The analytics part (Evaluations, Score, Label, Cohort curve,
// Velocity, IPM, Hook Rate) is computed by the analytics API; until it provides its own reader through
// CREATIVE_DETAIL_READER, those fields are returned as Pending or empty, never as a guessed number.
export class PgCreativeDetailReader implements CreativeDetailReader {
  constructor(private readonly pool: Pool) {}

  async read(creativeId: string): Promise<Plain<CreativeDetail> | null> {
    const creative = await this.pool.query<{ id: string; display_name: string }>(
      "SELECT id::text AS id, display_name FROM creatives WHERE id = $1::uuid",
      [creativeId],
    );
    const found = creative.rows[0];
    if (found === undefined) return null;
    const [media, spend, attributes, preview] = await Promise.all([
      this.pool.query<MediaRow>(MEDIA_SQL, [creativeId]),
      this.pool.query<{ spend: string }>(
        "SELECT COALESCE(SUM(spend_usd), 0)::text AS spend FROM agg_creative_daily WHERE creative_id = $1::uuid",
        [creativeId],
      ),
      this.pool.query<EffectiveAttribute>(
        `SELECT attribute, value, source, confidence::text AS confidence
         FROM creative_attributes_effective WHERE creative_id = $1::uuid ORDER BY attribute`,
        [creativeId],
      ),
      this.pool.query<{ preview_url: string }>(PREVIEW_SQL, [creativeId]),
    ]);
    const first = media.rows[0];
    return {
      id: found.id,
      display_name: found.display_name,
      kind: first?.kind ?? "image",
      thumbnail_url: media.rows.find((row) => row.thumbnail_url !== null)?.thumbnail_url ?? null,
      platforms: [...new Set(media.rows.map((row) => row.platform_code))],
      spend: spend.rows[0]?.spend ?? "0",
      ipm: { ...PENDING },
      hook_rate: { ...PENDING },
      score: null,
      label: null,
      platform_only: true,
      attributes: attributes.rows.map((row) => ({
        attribute: row.attribute,
        value: row.value,
        source: row.source,
        confidence: row.confidence,
      })),
      preview_url: preview.rows[0]?.preview_url ?? null,
      platform_media: media.rows.map((row) => ({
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
    };
  }
}
