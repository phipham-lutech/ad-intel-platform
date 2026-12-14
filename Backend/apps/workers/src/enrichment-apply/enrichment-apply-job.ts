import { applyAsset } from "./apply-asset";

import type { EnrichmentApplyStore, StagingCursor } from "./types";

export const ENRICHMENT_APPLY_JOB = "enrichment-apply";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface EnrichmentApplyLogger {
  warn(message: string): void;
}

export interface EnrichmentApplyDeps {
  store: EnrichmentApplyStore;
  batchSize: number;
  maxPerRun: number;
  giveUpDays: number;
  retryMinutes: number;
  staleRetryHours: number;
  logger: EnrichmentApplyLogger;
  now?: () => Date;
}

export interface EnrichmentApplyResult {
  processed: number;
  applied: number;
  pending: number;
  stale: number;
  empty: number;
  failed: number;
  createdCreatives: number;
  relinkedMedia: number;
  contestedMedia: number;
  attributes: number;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// One pass over the staged assets that are due: new or changed ones first, then unresolved ones whose retry time has
// passed, oldest change first within each group. An unresolved asset is deferred, so it is handled at most once per
// run. One failing asset is logged and skipped, so it never blocks the assets after it; it is picked up again in the
// next run.
export async function runEnrichmentApply(deps: EnrichmentApplyDeps): Promise<EnrichmentApplyResult> {
  const result: EnrichmentApplyResult = {
    processed: 0,
    applied: 0,
    pending: 0,
    stale: 0,
    empty: 0,
    failed: 0,
    createdCreatives: 0,
    relinkedMedia: 0,
    contestedMedia: 0,
    attributes: 0,
  };
  const now = deps.now ? deps.now() : new Date();
  const catalog = await deps.store.loadCatalog();
  const options = {
    catalog,
    now,
    giveUpAfterMs: deps.giveUpDays * DAY_MS,
    retryAfterMs: deps.retryMinutes * MINUTE_MS,
    staleRetryAfterMs: deps.staleRetryHours * HOUR_MS,
  };
  let cursor: StagingCursor | null = null;
  while (result.processed < deps.maxPerRun) {
    const limit = Math.min(deps.batchSize, deps.maxPerRun - result.processed);
    const batch = await deps.store.listDue(cursor, limit, now);
    if (batch.length === 0) break;
    for (const staged of batch) {
      cursor = { retry: staged.retry, version: staged.version, assetId: staged.creative.asset_id };
      result.processed += 1;
      try {
        const outcome = await deps.store.transaction((tx) => applyAsset(tx, staged, options));
        result[outcome.status] += 1;
        if (outcome.status === "empty") continue;
        result.relinkedMedia += outcome.relinked;
        result.contestedMedia += outcome.contested;
        if (outcome.contested > 0) {
          deps.logger.warn(
            `enrichment-apply: asset ${staged.creative.asset_id} shares ${String(outcome.contested)} Platform Media ` +
              "with an asset that already owns them; they were left in place",
          );
        }
        result.attributes += outcome.attributes;
        if (outcome.created) result.createdCreatives += 1;
      } catch (error) {
        result.failed += 1;
        deps.logger.warn(`enrichment-apply: asset ${staged.creative.asset_id} skipped: ${reasonOf(error)}`);
      }
    }
  }
  return result;
}
