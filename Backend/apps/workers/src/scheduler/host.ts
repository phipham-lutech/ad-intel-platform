import { Client, Pool } from "pg";

import { BullJobSink } from "./bull-job-sink";
import { startChannelListener, type ChannelListener } from "./channel-listener";
import { loadSchedulerConfig, type SchedulerConfig } from "./config";
import { HOUR_SYNC_CHANNEL } from "./hour-sync";
import { PgSchedulerStore } from "./pg-store";
import { createScheduler, type Scheduler } from "./scheduler";
import { todayCheckHandlers } from "./today-check";
import { BullTodayJobs, TODAY_CHECK_QUEUE } from "./today-jobs";
import { startTrackedAccountListener } from "./tracked-listener";

import type { AccountDiscoverySources } from "./discovery";
import type { SchedulerStore } from "./types";
import type { WorkerRuntime } from "../runtime/worker-runtime";
import type { Worker } from "bullmq";

export type SchedulerRuntime = Pick<WorkerRuntime, "queue" | "registry" | "startQueueWorker">;

export interface SchedulerHostOptions {
  source?: Record<string, string | undefined>;
  config?: SchedulerConfig;
  store?: SchedulerStore;
  sources?: AccountDiscoverySources;
  now?: () => number;
  warn?: (message: string, error?: unknown) => void;
}

export interface SchedulerHost {
  readonly scheduler: Scheduler;
  start(): Promise<Worker[]>;
  close(): Promise<void>;
}

// Queues that only the scheduler serves (gap recovery, its frequent check of today, account discovery, the nightly
// reconciliation and the reconcile requests from Data Health): nothing else listens on them, so the host starts their
// worker, and that of delivery-today-check with them. The tier queues (delivery-hot, delivery-stabilize,
// structure-sync) and backfill also carry the pull jobs of the pullers, and a queue has one worker, so the pullers
// start those with `scheduler.queueHandlers(queue, pullHandlers)` (ING-003..005).
const SCHEDULER_ONLY_QUEUES = [
  "gap-recovery",
  "gap-today",
  "account-discovery",
  "reconciliation",
  "reconcile-requests",
] as const;

// The scheduler on top of the worker runtime: its Postgres store, the BullMQ job sink and the config. start() starts
// the workers of the scheduler-only queues and, with DATABASE_URL, listens for Ad Accounts that start being tracked, so
// their structure is pulled before their first delivery lands, and for hours picked on the Data Health heatmap. The
// repeat ticks of spec 8.2 are written by the host once every worker runs (QueueRegistry.syncSchedulers), so only
// queues with a worker get one.
export function createSchedulerHost(runtime: SchedulerRuntime, options: SchedulerHostOptions = {}): SchedulerHost {
  const source = options.source ?? process.env;
  const config = options.config ?? loadSchedulerConfig(source);
  let pool: Pool | null = null;
  let store = options.store;
  if (!store) {
    const url = source.DATABASE_URL;
    if (!url) {
      throw new Error("DATABASE_URL is required for the scheduler store");
    }
    pool = new Pool({ connectionString: url });
    store = new PgSchedulerStore(pool);
  }
  const sink = new BullJobSink((name) => runtime.queue(name));
  const warn = options.warn ?? (() => undefined);
  const todayCheck = todayCheckHandlers({
    store,
    sink,
    jobs: new BullTodayJobs((name) => runtime.queue(name)),
    everyMs: config.deliveryTodayEveryMs,
    now: options.now ?? Date.now,
    warn,
  });
  const scheduler = createScheduler({
    store,
    sink,
    config,
    warn,
    ...(options.sources === undefined ? {} : { sources: options.sources }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const url = source.DATABASE_URL;
  let listeners: ChannelListener[] = [];
  return {
    scheduler,
    start: () => {
      if (url && listeners.length === 0) {
        const newClient = (): Client => new Client({ connectionString: url });
        listeners = [
          startTrackedAccountListener({
            newClient,
            onTracked: (adAccountId) => scheduler.runAccountTracked(adAccountId),
            warn,
          }),
          startChannelListener({
            channel: HOUR_SYNC_CHANNEL,
            name: "hour sync",
            newClient,
            onNotify: () => {
              scheduler.runHourSyncs().catch((error: unknown) => {
                warn("could not queue the picked hours, the next tick tries again", error);
              });
            },
            warn,
          }),
        ];
      }
      return Promise.resolve([
        ...SCHEDULER_ONLY_QUEUES.map((name) => runtime.startQueueWorker(name, scheduler.queueHandlers(name))),
        runtime.startQueueWorker(TODAY_CHECK_QUEUE, todayCheck),
      ]);
    },
    close: async () => {
      await Promise.all(listeners.map((listener) => listener.close()));
      listeners = [];
      await pool?.end();
    },
  };
}
