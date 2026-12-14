import { loadCreativeIdentityEnv } from "./config";
import { runCreativeIdentity, type CreativeIdentityDeps, type CreativeIdentityResult } from "./creative-identity-job";
import { PgCreativeIdentityStore } from "./pg-identity-store";
import { createThumbnailFetcher } from "./thumbnail-fetcher";

import type { Pool } from "pg";

export { CREATIVE_IDENTITY_JOB, runCreativeIdentity } from "./creative-identity-job";
export type { CreativeIdentityDeps, CreativeIdentityResult } from "./creative-identity-job";
export { creativeIdentityEnvSchema, loadCreativeIdentityEnv } from "./config";
export { linkByPHash, phashConfidence } from "./link-by-phash";
export { PHASH_BITS, computePHash, hammingDistance, isPHash } from "./phash";
export { PgCreativeIdentityStore } from "./pg-identity-store";
export { ThumbnailFetchError, createThumbnailFetcher } from "./thumbnail-fetcher";
export type * from "./types";

export function liveCreativeIdentityDeps(
  pool: Pool,
  source?: Record<string, string | undefined>,
): CreativeIdentityDeps {
  const env = loadCreativeIdentityEnv(source);
  return {
    store: new PgCreativeIdentityStore(pool),
    fetchThumbnail: createThumbnailFetcher(),
    maxDistance: env.CREATIVE_PHASH_MAX_HAMMING,
    batchSize: env.CREATIVE_IDENTITY_BATCH_SIZE,
    maxPerRun: env.CREATIVE_IDENTITY_MAX_PER_RUN,
    logger: {
      warn: (message) => {
        console.warn(message);
      },
    },
  };
}

// Handler for the `creative-identity` job: register it in the `jobs` map of WorkerRuntime.startQueueWorker for the
// queue that runs after structure-sync has stored new Platform Media thumbnails.
export function createCreativeIdentityHandler(deps: CreativeIdentityDeps): () => Promise<CreativeIdentityResult> {
  return () => runCreativeIdentity(deps);
}
