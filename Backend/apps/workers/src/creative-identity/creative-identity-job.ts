import { linkByPHash } from "./link-by-phash";
import { computePHash } from "./phash";
import { ThumbnailFetchError } from "./thumbnail-fetcher";

import type { ThumbnailFetcher } from "./thumbnail-fetcher";
import type { CreativeIdentityStore, HashFailure, PendingMedia } from "./types";

export const CREATIVE_IDENTITY_JOB = "creative-identity";

// A retryable failure (timeout, network, 429, 5xx) is tried again after 15 min, 30 min, 1 h and 2 h; the fifth failure
// for one thumbnail URL is final until structure sync stores a different URL.
export const MAX_RETRYABLE_ATTEMPTS = 5;
const FIRST_RETRY_MS = 15 * 60 * 1000;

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
  now?: () => Date;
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

type HashAttempt = { phash: string } | { error: string; retryable: boolean };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function hashThumbnail(deps: CreativeIdentityDeps, media: PendingMedia): Promise<HashAttempt> {
  let image: Buffer;
  try {
    image = await deps.fetchThumbnail(media.thumbnailUrl);
  } catch (error) {
    const retryable = error instanceof ThumbnailFetchError ? error.retryable : true;
    return { error: reasonOf(error), retryable };
  }
  try {
    return { phash: await computePHash(image) };
  } catch (error) {
    // The same bytes would fail to decode again, so only a new thumbnail URL can change the outcome.
    return { error: `thumbnail could not be decoded: ${reasonOf(error)}`, retryable: false };
  }
}

function failureOf(media: PendingMedia, error: string, retryable: boolean, now: Date): HashFailure {
  const attempts = media.attempts + 1;
  const retryAt =
    retryable && attempts < MAX_RETRYABLE_ATTEMPTS
      ? new Date(now.getTime() + FIRST_RETRY_MS * 2 ** (attempts - 1))
      : null;
  return { mediaId: media.id, thumbnailUrl: media.thumbnailUrl, attempts, retryAt, error };
}

// One pass over the Platform Media that have a thumbnail URL and no pHash. A media whose thumbnail cannot be fetched
// or decoded is recorded as failed, so it never blocks the media after it, in this run or in the next ones: it is
// pending again only once its retry is due or its thumbnail URL changes.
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
  const now = deps.now ? deps.now() : new Date();
  let cursor: string | null = null;
  while (result.processed < deps.maxPerRun) {
    const limit = Math.min(deps.batchSize, deps.maxPerRun - result.processed);
    const batch = await deps.store.listPending(cursor, limit, now);
    if (batch.length === 0) break;
    for (const media of batch) {
      cursor = media.id;
      result.processed += 1;
      const attempt = await hashThumbnail(deps, media);
      if ("error" in attempt) {
        const failure = failureOf(media, attempt.error, attempt.retryable, now);
        await deps.store.recordFailure(failure);
        const next = failure.retryAt ? `retry at ${failure.retryAt.toISOString()}` : "no retry until the URL changes";
        deps.logger.warn(`creative-identity: platform media ${media.id} skipped (${next}): ${attempt.error}`);
        result.failed += 1;
        continue;
      }
      const outcome = await linkByPHash(deps.store, media.id, attempt.phash, deps.maxDistance);
      result[outcome.status] += 1;
    }
  }
  return result;
}
