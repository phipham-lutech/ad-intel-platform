import { deriveAttributes } from "./attributes";
import { adRefKey, platformRefKey } from "./refs";
import { videoFactsWrite } from "./video-facts";

import type { ApplyTransaction, AssetOutcome, MediaState, ResolvedRef, StagedEnrichment } from "./types";
import type { AttributeCatalog } from "@adintel/shared";

// An id match between a Platform Media and an Ads Management asset is exact, so the link is fully confident.
export const ENRICHMENT_LINK_CONFIDENCE = "1.000";

export interface ApplyOptions {
  catalog: AttributeCatalog;
  now: Date;
  // A row whose references still match nothing this long after it was fetched turns stale.
  giveUpAfterMs: number;
  // Delay before a pending row is tried again.
  retryAfterMs: number;
  // Delay before a stale row is tried again, so Platform Media that arrive late are still linked.
  staleRetryAfterMs: number;
}

const SOURCE_RANK = { enrichment: 0, manual: 1, phash: 2 } as const;

function creativeOrder(a: MediaState, b: MediaState): number {
  const byRank = rankOf(a) - rankOf(b);
  if (byRank !== 0) return byRank;
  const byAge = (a.creativeCreatedAt?.getTime() ?? 0) - (b.creativeCreatedAt?.getTime() ?? 0);
  if (byAge !== 0) return byAge;
  return (a.creativeId ?? "").localeCompare(b.creativeId ?? "");
}

function rankOf(media: MediaState): number {
  return media.linkSource === null ? 3 : SOURCE_RANK[media.linkSource];
}

function ownedByOther(media: MediaState, assetId: string): boolean {
  return media.creativeOwner !== null && media.creativeOwner !== assetId;
}

// The Creative the asset belongs to: the one it already owns, else among Creatives no other asset owns, the one an
// earlier enrichment chose, else the one an operator chose for a Platform Media of the asset, else the oldest Creative
// that pHash gave one of its Platform Media. Null when a new Creative is needed.
export function pickAnchor(assetId: string, owned: string | null, media: readonly MediaState[]): string | null {
  if (owned !== null) return owned;
  const candidates = media
    .filter((item) => item.creativeId !== null && !ownedByOther(item, assetId))
    .sort(creativeOrder);
  return candidates[0]?.creativeId ?? null;
}

function uniqueMedia(resolved: readonly ResolvedRef[]): MediaState[] {
  const byId = new Map<string, MediaState>();
  for (const item of resolved) byId.set(item.media.mediaId, item.media);
  return [...byId.values()];
}

// A manual link is the operator's decision, and an enrichment link to a Creative another asset owns means Ads
// Management maps the media to two assets; both stay where they are.
function linkDecision(item: MediaState, creativeId: string, assetId: string): "skip" | "contested" | "move" {
  if (item.linkSource === "manual") return "skip";
  if (item.linkSource === "enrichment" && item.creativeId === creativeId) return "skip";
  if (item.linkSource === "enrichment" && ownedByOther(item, assetId)) return "contested";
  return "move";
}

// Applies one staged asset: link its Platform Media to the Creative it owns with source enrichment and make the
// enrichment Attributes of that Creative match the asset. Attributes are written as source enrichment rows, so a
// manual row on the same Attribute keeps winning in creative_attributes_effective.
export async function applyAsset(
  tx: ApplyTransaction,
  staged: StagedEnrichment,
  options: ApplyOptions,
): Promise<AssetOutcome> {
  const { creative } = staged;
  const assetId = creative.asset_id;
  // Video facts are keyed by the video id alone, so they are stored even before any Platform Media of the asset exists.
  const videoFacts = videoFactsWrite(creative);
  if (videoFacts !== null) await tx.writeVideoFacts(videoFacts);
  const referenced = creative.platform_refs.length + creative.ad_refs.length;
  if (referenced === 0) {
    await tx.markApplied(assetId, staged.version);
    return { status: "empty" };
  }
  const byPlatform = await tx.findMediaByPlatformRefs(creative.platform_refs);
  const byAd = await tx.findMediaByAdRefs(creative.ad_refs);
  const found = new Set([...byPlatform, ...byAd].map((item) => item.key));
  const complete =
    creative.platform_refs.every((ref) => found.has(platformRefKey(ref))) &&
    creative.ad_refs.every((ref) => found.has(adRefKey(ref)));
  const media = uniqueMedia([...byPlatform, ...byAd]);
  const stale = options.now.getTime() - staged.fetchedAt.getTime() >= options.giveUpAfterMs;
  const unresolved = stale ? "stale" : "pending";
  const retryAt = new Date(options.now.getTime() + (stale ? options.staleRetryAfterMs : options.retryAfterMs));

  if (media.length === 0) {
    await tx.deferRetry(assetId, staged.version, retryAt);
    return { status: unresolved, creativeId: null, created: false, relinked: 0, contested: 0, attributes: 0 };
  }

  const existing = pickAnchor(assetId, staged.creativeId, media);
  const created = existing === null;
  const creativeId = existing ?? (await tx.createCreative(creative.original_name));
  if (staged.creativeId !== creativeId) await tx.claimCreative(assetId, creativeId);

  let relinked = 0;
  let contested = 0;
  const left = new Set<string>();
  for (const item of media) {
    const decision = linkDecision(item, creativeId, assetId);
    if (decision === "contested") contested += 1;
    if (decision !== "move") continue;
    await tx.linkMedia(item.mediaId, creativeId, ENRICHMENT_LINK_CONFIDENCE);
    if (item.creativeId !== null && item.creativeId !== creativeId) left.add(item.creativeId);
    relinked += 1;
  }
  for (const previous of left) await tx.releaseIfEmpty(previous);

  const entries = deriveAttributes(creative, options.catalog);
  await tx.replaceAttributes(creativeId, entries);

  const outcome = { creativeId, created, relinked, contested, attributes: entries.length };
  if (complete) {
    await tx.markApplied(assetId, staged.version);
    return { status: "applied", ...outcome };
  }
  await tx.deferRetry(assetId, staged.version, retryAt);
  return { status: unresolved, ...outcome };
}
