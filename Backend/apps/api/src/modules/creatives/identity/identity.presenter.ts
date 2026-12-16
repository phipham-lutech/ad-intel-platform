import { pendingFigures, pendingMetric } from "../../analytics/report.mapper";

import type { CreativeIdentityView } from "./identity.types";
import type { CreativeDetail } from "../../../openapi/contract/evaluation.dto";

type Plain<T> = T extends readonly (infer Item)[]
  ? Plain<Item>[]
  : T extends object
    ? { [K in keyof T]: Plain<T[K]> }
    : T;

export type CreativeDetailBody = Plain<CreativeDetail>;

const KIND_ORDER = ["video", "playable", "image"] as const;

// A merge or split answers with the identity facts it owns. Metrics, Evaluations and Recommendations belong to the
// Evaluation read path and change with the new identity, so they come back pending or empty: re-read
// GET /creatives/{id} for them.
export function toCreativeDetail(view: CreativeIdentityView): CreativeDetailBody {
  const kinds = new Set(view.media.map((media) => media.kind));
  return {
    id: view.id,
    display_name: view.displayName,
    kind: KIND_ORDER.find((kind) => kinds.has(kind)) ?? "image",
    thumbnail_url: view.media.find((media) => media.thumbnailUrl !== null)?.thumbnailUrl ?? null,
    platforms: [...new Set(view.media.map((media) => media.platform))].sort(),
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
    score: null,
    label: null,
    platform_only: true,
    attributes: view.attributes.map((attribute) => ({ ...attribute })),
    preview_url: null,
    platform_media: view.media.map((media) => ({
      id: media.id,
      platform: media.platform,
      ad_account_id: media.adAccountId,
      external_ref: media.externalRef,
      kind: media.kind,
      thumbnail_url: media.thumbnailUrl,
      link_source: media.linkSource,
      link_confidence: media.linkConfidence,
    })),
    evaluations: [],
    cohort_curve: [],
    velocity: [],
    latest_recommendation: null,
    last_synced_at: null,
    delivery: pendingFigures(),
    campaigns: [],
    ads: [],
    ai_analysis: null,
  };
}
