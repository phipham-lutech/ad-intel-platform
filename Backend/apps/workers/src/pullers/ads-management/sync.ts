import { AdsManagementError } from "./client";

import type { EnrichmentCreative, EnrichmentSource } from "./client";
import type { EnrichmentAlerts, EnrichmentCursorStore, EnrichmentStagingStore, SyncLogger } from "./ports";

export interface EnrichmentSyncDeps {
  source: EnrichmentSource;
  staging: EnrichmentStagingStore;
  cursors: EnrichmentCursorStore;
  alerts: EnrichmentAlerts;
  logger: SyncLogger;
  pageSize: number;
  maxPagesPerRun: number;
}

export type EnrichmentSyncOutcome =
  | { status: "synced"; pages: number; items: number; changed: number; complete: boolean; updatedSince: string | null }
  | { status: "failed"; code: string; pages: number; items: number }
  | { status: "aborted" };

function newest(items: readonly EnrichmentCreative[], current: string | null): string | null {
  let best = current;
  for (const item of items) {
    if (best === null || Date.parse(item.updated_at) > Date.parse(best)) {
      best = item.updated_at;
    }
  }
  return best;
}

function failureCode(error: unknown): string {
  return error instanceof AdsManagementError ? error.code : "STORE_ERROR";
}

function failureText(error: unknown): string {
  if (error instanceof AdsManagementError) {
    return `${error.code}: ${error.message}`;
  }
  return error instanceof Error ? error.name : "unknown error";
}

async function settleAlert(action: () => Promise<void>, logger: SyncLogger, what: "raise" | "resolve"): Promise<void> {
  try {
    await action();
  } catch {
    logger.warn(`enrichment-sync: could not ${what} the enrichment_down alert`);
  }
}

// updated_since only moves forward after a page has been staged. The window is inclusive and staging is idempotent, so
// a crash or a failed page costs at most one re-fetched page on the next tick. A failure raises enrichment_down and
// ends the run: the next 15 minute tick is the retry, so the queue never retries on its own.
export async function runEnrichmentSync(
  deps: EnrichmentSyncDeps,
  signal?: AbortSignal,
): Promise<EnrichmentSyncOutcome> {
  let pages = 0;
  let items = 0;
  let changed = 0;
  try {
    const state = await deps.cursors.load();
    let updatedSince = state.updatedSince;
    let cursor: string | null = null;
    let complete = false;
    while (pages < deps.maxPagesPerRun) {
      signal?.throwIfAborted();
      const page = await deps.source.fetchPage({ updatedSince, cursor, limit: deps.pageSize }, signal);
      pages += 1;
      items += page.items.length;
      changed += await deps.staging.upsertMany(page.items);
      const advanced = newest(page.items, updatedSince);
      if (advanced !== updatedSince) {
        updatedSince = advanced;
        await deps.cursors.save({ updatedSince });
      }
      if (page.next_cursor === null) {
        complete = true;
        break;
      }
      if (page.next_cursor === cursor) {
        throw new AdsManagementError("INVALID_RESPONSE", "next_cursor did not advance");
      }
      cursor = page.next_cursor;
    }
    await settleAlert(() => deps.alerts.resolve(), deps.logger, "resolve");
    deps.logger.info(
      `enrichment-sync: ${String(items)} items in ${String(pages)} pages, ${String(changed)} changed` +
        (complete ? "" : ", page budget reached, continuing next run"),
    );
    return { status: "synced", pages, items, changed, complete, updatedSince };
  } catch (error) {
    if (signal?.aborted) {
      return { status: "aborted" };
    }
    deps.logger.warn(`enrichment-sync failed: ${failureText(error)}`);
    await settleAlert(() => deps.alerts.raise(), deps.logger, "raise");
    return { status: "failed", code: failureCode(error), pages, items };
  }
}
