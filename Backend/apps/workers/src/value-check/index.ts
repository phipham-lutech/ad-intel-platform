import { RECHECK_JOB, VALUE_CHECK_QUEUE, valueCheckHandlers } from "./check";
import { createPlatformReader } from "./readers";
import { PgValueCheckStore } from "./store";
import { BullJobSink } from "../scheduler/bull-job-sink";
import { loadSchedulerConfig } from "../scheduler/config";
import { PgSchedulerStore } from "../scheduler/pg-store";

import type { QueueWorkerHandlers, WorkerRuntime } from "../runtime/worker-runtime";
import type { FetchLike } from "@adintel/platform-clients";
import type { Pool } from "pg";

export { VALUE_CHECK_QUEUE } from "./check";

export interface ValueCheckWiring {
  runtime: Pick<WorkerRuntime, "queue" | "limiter">;
  pool: Pool;
  encryptionKey: string;
  source: Record<string, string | undefined>;
  warn: (message: string) => void;
  fetch?: FetchLike;
}

export function liveValueCheck(wiring: ValueCheckWiring): QueueWorkerHandlers {
  const { runtime, pool, encryptionKey, source, warn, fetch } = wiring;
  const config = loadSchedulerConfig(source);
  return valueCheckHandlers({
    accounts: new PgSchedulerStore(pool),
    store: new PgValueCheckStore(pool),
    read: createPlatformReader({
      pool,
      encryptionKey,
      limiter: runtime.limiter,
      ...(fetch === undefined ? {} : { fetch }),
    }),
    sink: new BullJobSink((name) => runtime.queue(name)),
    recheckLater: async (targets, delayMs) => {
      await runtime.queue(VALUE_CHECK_QUEUE).add(RECHECK_JOB, { targets }, { delay: delayMs });
    },
    everyMs: config.deliveryTodayEveryMs,
    hourlyPlatforms: config.quotaLimitedPlatforms,
    now: Date.now,
    warn,
  });
}
