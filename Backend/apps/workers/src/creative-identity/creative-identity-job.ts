import { linkByPHash } from "./link-by-phash";
import { computePHash } from "./phash";

import type { ThumbnailFetcher } from "./thumbnail-fetcher";
import type { CreativeIdentityStore, PendingMedia } from "./types";

export const CREATIVE_IDENTITY_JOB = "creative-identity";

export interface CreativeIdentityLogger {
  warn(message: string): void;
}

export interface CreativeIdentityDeps {
  store: CreativeIdentityStore;
  fetchThumbnail: ThumbnailFetcher;
  maxDistance: number;
  batchSize: number;
  maxPerRun: number;
  logger: CreativeIdentityLogger;
}

export interface CreativeIdentityResult {
  processed: number;
  created: number;
  linked: number;
  unchanged: number;
  kept: number;
  missing: number;
  failed: number;
}

async function hashThumbnail(deps: CreativeIdentityDeps, media: PendingMedia): Promise<string | null> {
  try {
    return await computePHash(await deps.fetchThumbnail(media.thumbnailUrl));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    deps.logger.warn(`creative-identity: platform media ${media.id} skipped: ${reason}`);
    return null;
  }
}

// One pass over the Platform Media that have a thumbnail URL and no pHash. A media whose thumbnail cannot be fetched
// or decoded stays pending and is tried again on the next pass; it never blocks the media after it.
export async function runCreativeIdentity(deps: CreativeIdentityDeps): Promise<CreativeIdentityResult> {
  const result: CreativeIdentityResult = {
    processed: 0,
    created: 0,
    linked: 0,
    unchanged: 0,
    kept: 0,
    missing: 0,
    failed: 0,
  };
  let cursor: string | null = null;
  while (result.processed < deps.maxPerRun) {
    const limit = Math.min(deps.batchSize, deps.maxPerRun - result.processed);
    const batch = await deps.store.listPending(cursor, limit);
    if (batch.length === 0) break;
    for (const media of batch) {
      cursor = media.id;
      result.processed += 1;
      const phash = await hashThumbnail(deps, media);
      if (phash === null) {
        result.failed += 1;
        continue;
      }
      const outcome = await linkByPHash(deps.store, media.id, phash, deps.maxDistance);
      result[outcome.status] += 1;
    }
  }
  return result;
}
