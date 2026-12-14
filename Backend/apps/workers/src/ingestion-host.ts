import { SecretCipher, type ClientLogger } from "@adintel/platform-clients";
import { Pool } from "pg";

import { buildMetaPullHandler } from "./pullers/meta/wiring";
import { createWorkerRuntime } from "./runtime/worker-runtime";
import { createSchedulerHost, type SchedulerHost, type SchedulerRuntime } from "./scheduler/host";
import { PgSchedulerStore } from "./scheduler/pg-store";

import type { WorkersObservability } from "./observability/workers-observability";
import type { PlatformPullHandlers } from "./runtime/pull-processor";
import type { QueueName } from "./runtime/queue-registry";
import type { Worker } from "bullmq";

// Queues that carry the pull jobs of the pullers next to the scheduler tick (or the backfill plan job). A queue has one
// worker, so every platform handler of a queue is passed in the same startQueueWorker call.
export const PULL_QUEUES = [
  "delivery-hot",
  "delivery-stabilize",
  "structure-sync",
  "backfill",
] as const satisfies readonly QueueName[];

type Source = Record<string, string | undefined>;

const present = (value: string | undefined): value is string => value !== undefined && value !== "";

// The pipeline needs Redis for its queues and Postgres for the scheduler and the pullers; without either it stays off
// and the process only serves /healthz and /metrics.
export function ingestionEnabled(source: Source): boolean {
  return present(source.REDIS_URL) && present(source.DATABASE_URL);
}

// Starts the scheduler (its repeat ticks and the gap-recovery and account-discovery workers), then one worker per pull
// queue that routes the scheduler tick and the pull jobs of every platform.
export async function startPullQueues(
  runtime: SchedulerRuntime,
  scheduler: SchedulerHost,
  pull: PlatformPullHandlers<unknown>,
): Promise<Worker[]> {
  const workers = await scheduler.start();
  for (const queue of PULL_QUEUES) {
    workers.push(runtime.startQueueWorker(queue, scheduler.scheduler.queueHandlers(queue, pull)));
  }
  return workers;
}

export interface IngestionHost {
  start(): Promise<void>;
  close(): Promise<void>;
}

function clientLogger(observability: WorkersObservability): ClientLogger {
  const logger = observability.logger.child({ component: "platform-client" });
  return {
    info: (message) => {
      logger.info(message);
    },
    warn: (message) => {
      logger.warn(message);
    },
  };
}

// The ingestion pipeline of the workers process, wired to Redis, R2 and Postgres. Meta is the only puller wired so far;
// its credential secrets are decrypted with the CREDENTIAL_ENCRYPTION_KEY the api encrypts them with.
export function createIngestionHost(observability: WorkersObservability, source: Source = process.env): IngestionHost {
  const key = source.CREDENTIAL_ENCRYPTION_KEY;
  if (!present(key)) {
    throw new Error("CREDENTIAL_ENCRYPTION_KEY is required to run the pullers");
  }
  const cipher = new SecretCipher(key);
  const runtime = createWorkerRuntime({ source, observability });
  const pool = new Pool({ connectionString: source.DATABASE_URL, max: 8 });
  pool.on("error", (error) => {
    observability.logger.error({ err: error }, "postgres pool error");
  });
  const scheduler = createSchedulerHost(runtime, { source, store: new PgSchedulerStore(pool) });
  const meta = buildMetaPullHandler({
    sql: pool,
    decrypt: (stored) => cipher.decrypt(stored),
    logger: clientLogger(observability),
  });
  return {
    start: async () => {
      const workers = await startPullQueues(runtime, scheduler, { meta });
      observability.logger.info({ queues: workers.map((worker) => worker.name) }, "ingestion pipeline started");
    },
    close: async () => {
      await runtime.close();
      await scheduler.close();
      await pool.end();
    },
  };
}
