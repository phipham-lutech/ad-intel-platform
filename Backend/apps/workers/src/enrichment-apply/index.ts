import { loadEnrichmentApplyEnv } from "./config";
import { runEnrichmentApply, type EnrichmentApplyDeps, type EnrichmentApplyResult } from "./enrichment-apply-job";
import { PgEnrichmentApplyStore } from "./pg-apply-store";

import type { Pool } from "pg";

export { applyAsset, pickAnchor, ENRICHMENT_LINK_CONFIDENCE } from "./apply-asset";
export { deriveAttributes, MEASURED_CONFIDENCE, NAMING_CONFIDENCE } from "./attributes";
export { enrichmentApplyEnvSchema, loadEnrichmentApplyEnv } from "./config";
export { ENRICHMENT_APPLY_JOB, runEnrichmentApply } from "./enrichment-apply-job";
export type { EnrichmentApplyDeps, EnrichmentApplyResult } from "./enrichment-apply-job";
export { PgEnrichmentApplyStore } from "./pg-apply-store";
export type * from "./types";

export function liveEnrichmentApplyDeps(pool: Pool, source?: Record<string, string | undefined>): EnrichmentApplyDeps {
  const env = loadEnrichmentApplyEnv(source);
  const warn = (message: string): void => {
    console.warn(message);
  };
  return {
    store: new PgEnrichmentApplyStore(pool, (assetId) => {
      warn(`enrichment-apply: staged asset ${assetId} does not match contract enrichment-creatives.v1 and is skipped`);
    }),
    batchSize: env.ENRICHMENT_APPLY_BATCH_SIZE,
    maxPerRun: env.ENRICHMENT_APPLY_MAX_PER_RUN,
    giveUpDays: env.ENRICHMENT_APPLY_GIVE_UP_DAYS,
    retryMinutes: env.ENRICHMENT_APPLY_RETRY_MINUTES,
    staleRetryHours: env.ENRICHMENT_APPLY_STALE_RETRY_HOURS,
    logger: { warn },
  };
}

// Handler for the `enrichment-apply` job: register it in the `jobs` map of WorkerRuntime.startQueueWorker for the queue
// that runs after enrichment-sync has staged new or changed assets.
export function createEnrichmentApplyHandler(deps: EnrichmentApplyDeps): () => Promise<EnrichmentApplyResult> {
  return () => runEnrichmentApply(deps);
}
