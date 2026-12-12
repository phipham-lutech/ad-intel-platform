import { Redis } from "ioredis";

import { DeadLetterQueue } from "./dead-letter";
import { loadRuntimeEnv, type RuntimeEnv } from "./env";
import { IngestPipeline } from "./ingest-pipeline";
import { IngestPublisher, INGEST_RAW_STREAM } from "./ingest-publisher";
import { R2ObjectStore, type ObjectStore } from "./object-store";
import { PullLock, type PullLockOptions } from "./pull-lock";
import { createPullProcessor, type PullHandler } from "./pull-processor";
import { QueueRegistry, pullBudget, type QueueName } from "./queue-registry";
import { RawStore, RedisDigestIndex } from "./raw-store";
import { DEFAULT_RATE_LIMITS, TokenBucketLimiter, type RateLimitConfig } from "./token-bucket";

import type { Queue, Worker } from "bullmq";

export interface WorkerRuntimeOptions {
  source?: Record<string, string | undefined>;
  objectStore?: ObjectStore;
  queuePrefix?: string;
  streamName?: string;
  rateLimits?: RateLimitConfig;
  lock?: PullLockOptions;
  backoffBaseMs?: number;
  concurrency?: number;
}

export interface WorkerRuntime {
  readonly redis: Redis;
  readonly registry: QueueRegistry;
  readonly deadLetters: DeadLetterQueue;
  readonly ingest: IngestPipeline;
  queue(name: QueueName): Queue;
  startPullWorker<R>(name: QueueName, handler: PullHandler<R>): Worker;
  close(): Promise<void>;
}

const DEFAULT_CONCURRENCY = 4;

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
  });
  const deadLetters = new DeadLetterQueue(redis, prefix === undefined ? {} : { prefix });
  const ingest = new IngestPipeline(
    new RawStore(objects, new RedisDigestIndex(redis)),
    new IngestPublisher(redis, options.streamName ?? INGEST_RAW_STREAM),
  );
  const lock = new PullLock(redis, options.lock);
  const limiter = new TokenBucketLimiter(redis, options.rateLimits ?? DEFAULT_RATE_LIMITS);

  return {
    redis,
    registry,
    deadLetters,
    ingest,
    queue: (name) => registry.queue(name),
    startPullWorker: (name, handler) => {
      const budget = pullBudget(name);
      const processor = createPullProcessor(
        { lock, limiter, ingest, bucketReserveRatio: budget.bucketReserveRatio },
        handler,
      );
      const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
      const worker = registry.worker(name, processor, {
        concurrency: budget.maxConcurrency === null ? concurrency : Math.min(concurrency, budget.maxConcurrency),
      });
      deadLetters.attach(worker);
      return worker;
    },
    close: async () => {
      await registry.close();
      await deadLetters.close();
      objects.close();
      redis.disconnect();
    },
  };
}
