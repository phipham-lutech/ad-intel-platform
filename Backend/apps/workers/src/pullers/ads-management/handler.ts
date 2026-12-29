import { SqlEnrichmentAlerts } from "./alerts";
import { AdsManagementClient, type FetchLike } from "./client";
import { RedisEnrichmentCursorStore } from "./cursor-store";
import { silentLogger, type SqlExecutor, type SyncLogger } from "./ports";
import { SqlEnrichmentStagingStore } from "./staging-store";
import { runEnrichmentSync, type EnrichmentSyncDeps, type EnrichmentSyncOutcome } from "./sync";
import { PullLock, type PullLockOptions } from "../../runtime/pull-lock";

import type { AdsManagementSettingsSource } from "./settings-source";
import type { JobHandlers } from "../../runtime/job-router";
import type { WorkerRuntime } from "../../runtime/worker-runtime";
import type { Worker } from "bullmq";
import type { Redis } from "ioredis";

export const ENRICHMENT_SYNC_QUEUE = "enrichment-sync";
export const ENRICHMENT_LOCK_KEY = "lock:pull:ads-management:global:enrichment:sync";

export type EnrichmentTickOutcome =
  EnrichmentSyncOutcome | { status: "disabled" } | { status: "skipped"; reason: "locked" };

export type EnrichmentTick = () => Promise<EnrichmentTickOutcome>;

export interface EnrichmentLock {
  withLock<T>(
    key: string,
    work: (signal: AbortSignal) => Promise<T> | T,
  ): Promise<{ acquired: true; value: T } | { acquired: false }>;
}

export interface EnrichmentTickDeps {
  // A fixed connection, none (null), or a resolver asked on every tick.
  sync: EnrichmentSyncDeps | null | (() => Promise<EnrichmentSyncDeps | null>);
  lock?: EnrichmentLock;
}

// The tick never throws for an Ads Management problem: BullMQ would otherwise retry the job with backoff, and a down
// Enrichment Source is reported once per tick through the enrichment_down alert instead.
export function createEnrichmentSyncTick(deps: EnrichmentTickDeps): EnrichmentTick {
  const lock = deps.lock;
  const resolve =
    typeof deps.sync === "function" ? deps.sync : () => Promise.resolve(deps.sync as EnrichmentSyncDeps | null);
  return async () => {
    const sync = await resolve();
    if (sync === null) {
      return { status: "disabled" };
    }
    if (!lock) {
      return runEnrichmentSync(sync);
    }
    const locked = await lock.withLock(ENRICHMENT_LOCK_KEY, (signal) => runEnrichmentSync(sync, signal));
    return locked.acquired ? locked.value : { status: "skipped", reason: "locked" };
  };
}

export interface EnrichmentSyncWiring {
  settings: AdsManagementSettingsSource;
  redis: Redis;
  sql: SqlExecutor;
  fetchImpl?: FetchLike;
  logger?: SyncLogger;
  lock?: PullLockOptions;
}

export const ENRICHMENT_OFF_MESSAGE =
  "enrichment-sync is off: add an Ads Management connection in Settings or set ADS_MANAGEMENT_ENABLED, " +
  "ADS_MANAGEMENT_URL and ADS_MANAGEMENT_API_KEY";

// The connection is read on every tick; while there is none the tick reports disabled and says so once, until a
// connection appears and goes away again.
export function buildEnrichmentSyncTick(wiring: EnrichmentSyncWiring): EnrichmentTick {
  const logger = wiring.logger ?? silentLogger;
  const stores = {
    staging: new SqlEnrichmentStagingStore(wiring.sql),
    cursors: new RedisEnrichmentCursorStore(wiring.redis),
    alerts: new SqlEnrichmentAlerts(wiring.sql),
  };
  let announcedOff = false;
  return createEnrichmentSyncTick({
    sync: async () => {
      const settings = await wiring.settings.current();
      if (settings === null) {
        if (!announcedOff) logger.warn(ENRICHMENT_OFF_MESSAGE);
        announcedOff = true;
        return null;
      }
      announcedOff = false;
      return {
        ...stores,
        connection: wiring.settings,
        source: new AdsManagementClient(settings, wiring.fetchImpl, (message) => {
          logger.warn(message);
        }),
        logger,
        pageSize: settings.pageSize,
        maxPagesPerRun: settings.maxPagesPerRun,
      };
    },
    lock: new PullLock(wiring.redis, wiring.lock),
  });
}

// The enrichment-sync worker: the sync tick plus the extra jobs that share the queue (enrichment-apply, the video
// analysis requests).
export function startEnrichmentSyncWorker(
  runtime: Pick<WorkerRuntime, "redis" | "startQueueWorker">,
  wiring: Omit<EnrichmentSyncWiring, "redis">,
  options: { jobs?: JobHandlers; afterTick?: (outcome: EnrichmentTickOutcome) => Promise<void> } = {},
): Worker {
  const tick = buildEnrichmentSyncTick({ ...wiring, redis: runtime.redis });
  const afterTick = options.afterTick;
  return runtime.startQueueWorker(ENRICHMENT_SYNC_QUEUE, {
    tick: async () => {
      const outcome = await tick();
      if (afterTick) await afterTick(outcome);
      return outcome;
    },
    ...(options.jobs === undefined ? {} : { jobs: options.jobs }),
  });
}
