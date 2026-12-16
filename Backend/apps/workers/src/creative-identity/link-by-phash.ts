import { PHASH_BITS } from "./phash";

import type { CreativeIdentityStore, LinkOutcome } from "./types";

const CONFIDENCE_DIGITS = 3;

export function phashConfidence(distance: number): string {
  return (1 - distance / PHASH_BITS).toFixed(CONFIDENCE_DIGITS);
}

// Identity priority is enrichment, then pHash, then a manual decision. A Platform Media whose link came from
// enrichment or from an operator keeps it: the pHash is stored for later matches but never replaces that link.
// Otherwise the Platform Media joins the Creative of the nearest hash within maxDistance, or starts a new Creative.
export async function linkByPHash(
  store: CreativeIdentityStore,
  mediaId: string,
  phash: string,
  maxDistance: number,
): Promise<LinkOutcome> {
  return store.transaction(async (tx): Promise<LinkOutcome> => {
    const media = await tx.getMedia(mediaId);
    if (media === null) return { status: "missing" };
    await tx.setPHash(mediaId, phash);
    if (media.linkSource === "manual" || media.linkSource === "enrichment") {
      return { status: "kept", reason: media.linkSource };
    }
    const nearest = await tx.findNearest(phash, maxDistance, mediaId);
    if (nearest === null) {
      if (media.creativeId !== null) return { status: "unchanged", creativeId: media.creativeId };
      const creativeId = await tx.createCreative(media.displayName);
      await tx.linkMedia({ mediaId, creativeId, source: "phash", confidence: phashConfidence(0) });
      return { status: "created", creativeId };
    }
    if (media.creativeId === nearest.creativeId) return { status: "unchanged", creativeId: nearest.creativeId };
    await tx.linkMedia({
      mediaId,
      creativeId: nearest.creativeId,
      source: "phash",
      confidence: phashConfidence(nearest.distance),
    });
    return { status: "linked", creativeId: nearest.creativeId, distance: nearest.distance };
  });
}
