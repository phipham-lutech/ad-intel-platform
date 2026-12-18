import { INVALID_FACTS_ERROR } from "../pullers/ads-management/feed";

import type { EnrichmentCreative, VideoFactsFields } from "../pullers/ads-management/client";

// The video facts of one staged asset, ready to be stored once per Meta video it references (platform_refs with
// platform META carry the video_id as external_ref).
export interface VideoFactsWrite {
  assetId: string;
  externalRefs: string[];
  sourceUpdatedAt: string;
  status: VideoFactsFields["video_facts_status"];
  error: string | null;
  factsVersion: number | null;
  model: string | null;
  facts: NonNullable<VideoFactsFields["video_facts"]> | null;
  analyzedAt: string | null;
}

// null for a v1 row (no video facts at all) and for an asset without a Meta reference.
export function videoFactsWrite(creative: EnrichmentCreative): VideoFactsWrite | null {
  const status = creative.video_facts_status;
  if (status === undefined) return null;
  const externalRefs = [
    ...new Set(creative.platform_refs.filter((ref) => ref.platform === "META").map((ref) => ref.external_ref)),
  ];
  if (externalRefs.length === 0) return null;
  const facts = status === "ready" ? (creative.video_facts ?? null) : null;
  const broken = status === "ready" && facts === null;
  return {
    assetId: creative.asset_id,
    externalRefs,
    sourceUpdatedAt: creative.updated_at,
    status: broken ? "failed" : status,
    error: broken ? INVALID_FACTS_ERROR : facts === null ? (creative.video_facts_error ?? null) : null,
    factsVersion: facts?.facts_version ?? null,
    model: facts === null ? null : `${facts.model.provider}/${facts.model.model}`,
    facts,
    analyzedAt: facts?.analyzed_at ?? null,
  };
}
