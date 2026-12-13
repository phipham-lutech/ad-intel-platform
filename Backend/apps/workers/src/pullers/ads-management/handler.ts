import { SqlEnrichmentAlerts } from "./alerts";
import { AdsManagementClient, type FetchLike } from "./client";
import { RedisEnrichmentCursorStore } from "./cursor-store";
import { silentLogger, type SqlExecutor, type SyncLogger } from "./ports";
import { SqlEnrichmentStagingStore } from "./staging-store";
import { runEnrichmentSync, type EnrichmentSyncDeps, type EnrichmentSyncOutcome } from "./sync";
import { PullLock, type PullLockOptions } from "../../runtime/pull-lock";

import type { AdsManagementConfig } from "./config";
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
  sync: EnrichmentSyncDeps | null;
  lock?: EnrichmentLock;
}

// The tick never throws for an Ads Management problem: BullMQ would otherwise retry the job with backoff, and a down
// Enrichment Source is reported once per tick through the enrichment_down alert instead.
export function createEnrichmentSyncTick(deps: EnrichmentTickDeps): EnrichmentTick {
  const sync = deps.sync;
  const lock = deps.lock;
  return async () => {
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
  config: AdsManagementConfig;
  redis: Redis;
  sql: SqlExecutor;
  fetchImpl?: FetchLike;
  logger?: SyncLogger;
  lock?: PullLockOptions;
}

export function buildEnrichmentSyncTick(wiring: EnrichmentSyncWiring): EnrichmentTick {
  if (!wiring.config.enabled) {
    return createEnrichmentSyncTick({ sync: null });
  }
  const { config } = wiring;
  return createEnrichmentSyncTick({
    sync: {
      source: new AdsManagementClient(config, wiring.fetchImpl),
      staging: new SqlEnrichmentStagingStore(wiring.sql),
      cursors: new RedisEnrichmentCursorStore(wiring.redis),
      alerts: new SqlEnrichmentAlerts(wiring.sql),
      logger: wiring.logger ?? silentLogger,
      pageSize: config.pageSize,
      maxPagesPerRun: config.maxPagesPerRun,
    },
    lock: new PullLock(wiring.redis, wiring.lock),
  });
}

export function startEnrichmentSyncWorker(runtime: WorkerRuntime, wiring: Omit<EnrichmentSyncWiring, "redis">): Worker {
  return runtime.startQueueWorker(ENRICHMENT_SYNC_QUEUE, {
    tick: buildEnrichmentSyncTick({ ...wiring, redis: runtime.redis }),
  });
}
