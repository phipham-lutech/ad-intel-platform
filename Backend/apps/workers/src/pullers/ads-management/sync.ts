import { AdsManagementError } from "./client";

import type { EnrichmentCreative, EnrichmentSource } from "./client";
import type { EnrichmentAlerts, EnrichmentCursorStore, EnrichmentStagingStore, SyncLogger } from "./ports";
import type { AdsManagementSettingsSource } from "./settings-source";

export interface EnrichmentSyncDeps {
  source: EnrichmentSource;
  staging: EnrichmentStagingStore;
  cursors: EnrichmentCursorStore;
  alerts: EnrichmentAlerts;
  // Keeps the status of the Settings credential in step with what Ads Management says about it.
  connection?: Pick<AdsManagementSettingsSource, "rejected" | "accepted">;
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
  return `local store error: ${error instanceof Error ? error.name : "unknown error"}`;
}

async function settle(action: () => Promise<void>, logger: SyncLogger, what: string): Promise<void> {
  try {
    await action();
  } catch {
    logger.warn(`enrichment-sync: could not ${what}`);
  }
}

// Every request of a run sends the run's starting updated_since, because the opaque cursor may be bound to the query
// it came from. The newest updated_at seen is persisted after each staged page and becomes the next run's filter, so a
// crash or a failed page costs at most a re-fetch: the window is inclusive and staging is idempotent. An Ads Management
// failure raises enrichment_down; a local store failure (Postgres, Redis) is only logged, since it says nothing about
// Ads Management. Either way the run ends and the next 15 minute tick is the retry.
export async function runEnrichmentSync(
  deps: EnrichmentSyncDeps,
  signal?: AbortSignal,
): Promise<EnrichmentSyncOutcome> {
  let pages = 0;
  let items = 0;
  let changed = 0;
  try {
    const state = await deps.cursors.load();
    const since = state.updatedSince;
    let updatedSince = since;
    let cursor: string | null = null;
    let complete = false;
    while (pages < deps.maxPagesPerRun) {
      signal?.throwIfAborted();
      const page = await deps.source.fetchPage({ updatedSince: since, cursor, limit: deps.pageSize }, signal);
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
    await settle(() => deps.alerts.resolve(), deps.logger, "resolve the enrichment_down alert");
    await settle(async () => deps.connection?.accepted(), deps.logger, "clear the credential error");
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
    if (error instanceof AdsManagementError) {
      await settle(() => deps.alerts.raise(), deps.logger, "raise the enrichment_down alert");
      if (error.code === "UNAUTHORIZED") {
        await settle(async () => deps.connection?.rejected("UNAUTHORIZED"), deps.logger, "mark the credential");
      }
    }
    return { status: "failed", code: failureCode(error), pages, items };
  }
}
