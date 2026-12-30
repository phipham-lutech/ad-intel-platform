import { Redis } from "ioredis";

import { BacklogGate, DEFAULT_BACKLOG_LIMITS, RedisGroupBacklog } from "./backlog-gate";
import { DeadLetterQueue } from "./dead-letter";
import { loadRuntimeEnv, type RuntimeEnv } from "./env";
import { IngestPipeline, type UnchangedListener } from "./ingest-pipeline";
import { IngestPublisher, INGEST_RAW_STREAM } from "./ingest-publisher";
import { createJobRouter, type JobHandlers } from "./job-router";
import { R2ObjectStore, type ObjectStore } from "./object-store";
import { PullLock, type PullLockOptions } from "./pull-lock";
import {
  PULL_JOB_NAME,
  createPullProcessor,
  type PlatformPullHandlers,
  type PullHandler,
  type RateLimitListener,
} from "./pull-processor";
import { QueueRegistry, TICK_JOB_NAME, pullBudget, type QueueName } from "./queue-registry";
import { RawStore, RedisDigestIndex } from "./raw-store";
import { DEFAULT_RATE_LIMITS, TokenBucketLimiter, type RateLimitConfig } from "./token-bucket";
import { instrumentWorker } from "../observability/instrument-worker";

import type { WorkersObservability } from "../observability/workers-observability";
import type { Processor, Queue, Worker } from "bullmq";

export interface WorkerRuntimeOptions {
  source?: Record<string, string | undefined>;
  objectStore?: ObjectStore;
  queuePrefix?: string;
  streamName?: string;
  rateLimits?: RateLimitConfig;
  lock?: PullLockOptions;
  backoffBaseMs?: number;
  closeGraceMs?: number;
  concurrency?: number;
  observability?: WorkersObservability;
  unchanged?: UnchangedListener;
  rateLimited?: RateLimitListener;
}

export interface QueueWorkerHandlers {
  pull?: PullHandler<unknown> | PlatformPullHandlers<unknown>;
  tick?: Processor;
  jobs?: JobHandlers;
}

export interface TickOutcome {
  status: "skipped";
  reason: "no-tick-handler";
}

export interface WorkerRuntime {
  readonly redis: Redis;
  readonly registry: QueueRegistry;
  readonly deadLetters: DeadLetterQueue;
  readonly ingest: IngestPipeline;
  readonly limiter: TokenBucketLimiter;
  queue(name: QueueName): Queue;
  startQueueWorker(name: QueueName, handlers: QueueWorkerHandlers): Worker;
  startPullWorker<R>(name: QueueName, handlers: PullHandler<R> | PlatformPullHandlers<R>): Worker;
  close(): Promise<void>;
}

const skipTick: Processor = () =>
  Promise.resolve({ status: "skipped", reason: "no-tick-handler" } satisfies TickOutcome);

interface ResolvedObjectStore extends ObjectStore {
  close(): void;
}

function resolveObjectStore(env: RuntimeEnv, provided: ObjectStore | undefined): ResolvedObjectStore {
  if (provided) {
    return { put: (key, body, meta) => provided.put(key, body, meta), close: () => undefined };
  }
  return new R2ObjectStore(env);
}

export function createWorkerRuntime(options: WorkerRuntimeOptions = {}): WorkerRuntime {
  const env = loadRuntimeEnv(options.source);
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const objects = resolveObjectStore(env, options.objectStore);
  const prefix = options.queuePrefix;
  const registry = new QueueRegistry(redis, {
    ...(prefix === undefined ? {} : { prefix }),
    ...(options.backoffBaseMs === undefined ? {} : { backoffBaseMs: options.backoffBaseMs }),
    ...(options.closeGraceMs === undefined ? {} : { closeGraceMs: options.closeGraceMs }),
    everyMs: {
      "delivery-today": env.DELIVERY_TODAY_EVERY_MS,
      "delivery-today-check": env.DELIVERY_TODAY_EVERY_MS,
      "delivery-value-check": env.DELIVERY_TODAY_EVERY_MS,
    },
  });
  const deadLetters = new DeadLetterQueue(redis, prefix === undefined ? {} : { prefix });
  const ingest = new IngestPipeline(
    new RawStore(objects, new RedisDigestIndex(redis)),
    new IngestPublisher(redis, options.streamName ?? INGEST_RAW_STREAM),
    undefined,
    options.unchanged,
  );
  const lock = new PullLock(redis, options.lock);
  const googleOperations = env.GOOGLE_ADS_DAILY_OPERATIONS;
  const limiter = new TokenBucketLimiter(redis, options.rateLimits ?? DEFAULT_RATE_LIMITS, {
    google: googleOperations === "unlimited" ? undefined : googleOperations,
  });
  const backlog = {
    gate: new BacklogGate(
      new RedisGroupBacklog(redis, Math.max(...Object.values(DEFAULT_BACKLOG_LIMITS), env.INGEST_BACKLOG_FRESH) + 1),
      options.streamName ?? INGEST_RAW_STREAM,
      env.INGEST_GROUP,
      {
        fresh: env.INGEST_BACKLOG_FRESH,
        yesterday: env.INGEST_BACKLOG_YESTERDAY,
        recent: env.INGEST_BACKLOG_RECENT,
        bulk: env.INGEST_BACKLOG_BULK,
      },
    ),
  };

  const started = new Set<QueueName>();

  // One worker per queue: BullMQ workers on a queue compete for every job, so all platform handlers and the tick
  // handler of a queue must be routed by a single worker.
  function startQueueWorker(name: QueueName, handlers: QueueWorkerHandlers): Worker {
    if (started.has(name)) {
      throw new Error(`queue ${name} already has a worker; pass every platform handler in one call`);
    }
    const budget = pullBudget(name, env.BACKFILL_BUCKET_SHARE);
    const routes: JobHandlers = { ...handlers.jobs, [TICK_JOB_NAME]: handlers.tick ?? skipTick };
    if (handlers.pull) {
      routes[PULL_JOB_NAME] = createPullProcessor(
        {
          lock,
          limiter,
          ingest,
          backlog,
          bucketReserveRatio: budget.bucketReserveRatio,
          ...(options.rateLimited === undefined ? {} : { rateLimited: options.rateLimited }),
        },
        handlers.pull,
      );
    }
    const concurrency = options.concurrency ?? env.WORKER_CONCURRENCY;
    const worker = registry.worker(name, createJobRouter(routes), {
      concurrency: budget.maxConcurrency === null ? concurrency : Math.min(concurrency, budget.maxConcurrency),
    });
    deadLetters.attach(worker);
    if (options.observability) {
      instrumentWorker(worker, name, options.observability.ingestion, options.observability.logger);
    }
    started.add(name);
    return worker;
  }

  return {
    redis,
    registry,
    deadLetters,
    ingest,
    limiter,
    queue: (name) => registry.queue(name),
    startQueueWorker,
    startPullWorker: (name, handlers) => startQueueWorker(name, { pull: handlers }),
    close: async () => {
      await registry.close();
      await deadLetters.close();
      objects.close();
      redis.disconnect();
    },
  };
}
