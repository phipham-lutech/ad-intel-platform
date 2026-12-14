import { deriveAttributes } from "./attributes";
import { adRefKey, platformRefKey } from "./refs";

import type { ApplyTransaction, AssetOutcome, MediaState, ResolvedRef, StagedEnrichment } from "./types";
import type { AttributeCatalog } from "@adintel/shared";

// An id match between a Platform Media and an Ads Management asset is exact, so the link is fully confident.
export const ENRICHMENT_LINK_CONFIDENCE = "1.000";

export interface ApplyOptions {
  catalog: AttributeCatalog;
  now: Date;
  // A row whose references still match nothing this long after it was fetched is closed instead of retried forever.
  giveUpAfterMs: number;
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

// The Creative the asset belongs to: the one an earlier enrichment already chose, else the one an operator chose for a
// Platform Media of the asset, else the oldest Creative that pHash gave one of its Platform Media. Null when none of
// them has a Creative yet.
export function pickAnchor(media: readonly MediaState[]): string | null {
  const candidates = media.filter((item) => item.creativeId !== null).sort(creativeOrder);
  return candidates[0]?.creativeId ?? null;
}

function uniqueMedia(resolved: readonly ResolvedRef[]): MediaState[] {
  const byId = new Map<string, MediaState>();
  for (const item of resolved) byId.set(item.media.mediaId, item.media);
  return [...byId.values()];
}

function emptyOutcome(): AssetOutcome {
  return { status: "empty" };
}

// Applies one staged asset: link its Platform Media to one Creative with source enrichment and attach the enrichment
// Attributes. A Platform Media with a manual link is left alone, and Attributes are written as source enrichment rows,
// so a manual row on the same Attribute keeps winning in creative_attributes_effective.
export async function applyAsset(
  tx: ApplyTransaction,
  staged: StagedEnrichment,
  options: ApplyOptions,
): Promise<AssetOutcome> {
  const { creative } = staged;
  const referenced = creative.platform_refs.length + creative.ad_refs.length;
  if (referenced === 0) {
    await tx.markApplied(creative.asset_id, staged.version);
    return emptyOutcome();
  }
  const byPlatform = await tx.findMediaByPlatformRefs(creative.platform_refs);
  const byAd = await tx.findMediaByAdRefs(creative.ad_refs);
  const found = new Set([...byPlatform, ...byAd].map((item) => item.key));
  const complete =
    creative.platform_refs.every((ref) => found.has(platformRefKey(ref))) &&
    creative.ad_refs.every((ref) => found.has(adRefKey(ref)));
  const media = uniqueMedia([...byPlatform, ...byAd]);
  const giveUp = options.now.getTime() - staged.fetchedAt.getTime() >= options.giveUpAfterMs;

  if (media.length === 0) {
    if (giveUp) {
      await tx.markApplied(creative.asset_id, staged.version);
      return { status: "abandoned", creativeId: null, created: false, relinked: 0, attributes: 0 };
    }
    return { status: "pending", creativeId: null, created: false, relinked: 0, attributes: 0 };
  }

  const existing = pickAnchor(media);
  const created = existing === null;
  const creativeId = existing ?? (await tx.createCreative(creative.original_name));

  let relinked = 0;
  const left = new Set<string>();
  for (const item of media) {
    if (item.linkSource === "manual") continue;
    if (item.linkSource === "enrichment" && item.creativeId === creativeId) continue;
    await tx.linkMedia(item.mediaId, creativeId, ENRICHMENT_LINK_CONFIDENCE);
    if (item.creativeId !== null && item.creativeId !== creativeId) left.add(item.creativeId);
    relinked += 1;
  }
  for (const previous of left) await tx.releaseIfEmpty(previous);

  const entries = deriveAttributes(creative, options.catalog);
  await tx.writeAttributes(creativeId, entries);

  if (complete) {
    await tx.markApplied(creative.asset_id, staged.version);
    return { status: "applied", creativeId, created, relinked, attributes: entries.length };
  }
  if (giveUp) {
    await tx.markApplied(creative.asset_id, staged.version);
    return { status: "abandoned", creativeId, created, relinked, attributes: entries.length };
  }
  return { status: "pending", creativeId, created, relinked, attributes: entries.length };
}
