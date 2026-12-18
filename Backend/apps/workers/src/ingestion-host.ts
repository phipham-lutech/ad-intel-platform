import { SecretCipher, type ClientLogger } from "@adintel/platform-clients";
import { Pool } from "pg";

import { CREATIVE_IDENTITY_JOB, createCreativeIdentityHandler, liveCreativeIdentityDeps } from "./creative-identity";
import { createEnrichmentApplyHandler, ENRICHMENT_APPLY_JOB, liveEnrichmentApplyDeps } from "./enrichment-apply";
import { AI_ATTRIBUTES_QUEUE, liveAiAttributesTick } from "./jobs/ai-attributes";
import { createFxDailyTick, liveFxFetchers, PgFxRateStore, RedisFxEventPublisher } from "./jobs/fx";
import { liveVideoAnalysisTick, VIDEO_ANALYSIS_EVERY_MS, VIDEO_ANALYSIS_JOB } from "./jobs/video-analysis";
import {
  createAdjustAppSync,
  PgAdjustAppDirectory,
  PgAdjustCountryCoverage,
  PgAdjustCredentialStore,
  PgAdjustTokenStore,
  RedisCohortBatchEvents,
  startAdjustPullers,
} from "./pullers/adjust";
import {
  ENRICHMENT_SYNC_QUEUE,
  PgAdsManagementSettingsSource,
  startEnrichmentSyncWorker,
  type EnrichmentSyncWiring,
} from "./pullers/ads-management";
import { buildMetaPullHandler } from "./pullers/meta/wiring";
import { QUEUE_NAMES } from "./runtime/queue-registry";
import { createWorkerRuntime, type WorkerRuntime } from "./runtime/worker-runtime";
import { createSchedulerHost, type SchedulerHost, type SchedulerRuntime } from "./scheduler/host";
import { PgSchedulerStore } from "./scheduler/pg-store";

import type { WorkersObservability } from "./observability/workers-observability";
import type { JobHandlers } from "./runtime/job-router";
import type { PlatformPullHandlers } from "./runtime/pull-processor";
import type { QueueName } from "./runtime/queue-registry";
import type { Processor, Worker } from "bullmq";
import type { Pool as PgPool } from "pg";

// Queues that carry the pull jobs of the pullers next to the scheduler tick (or the backfill plan job). A queue has one
// worker, so every platform handler of a queue is passed in the same startQueueWorker call.
export const PULL_QUEUES = [
  "delivery-hot",
  "delivery-stabilize",
  "structure-sync",
  "backfill",
] as const satisfies readonly QueueName[];

export type PullQueue = (typeof PULL_QUEUES)[number];

// Creative Identity has no queue of its own in spec 8.2: it runs as a job on structure-sync, the queue that stores the
// Platform Media thumbnails it reads, on its own repeat next to the structure-sync tick.
export const CREATIVE_IDENTITY_EVERY_MS = 30 * 60_000;

type Source = Record<string, string | undefined>;

const present = (value: string | undefined): value is string => value !== undefined && value !== "";

// The pipeline needs Redis for its queues and Postgres for the scheduler and the pullers; without either it stays off
// and the process only serves /healthz and /metrics.
export function ingestionEnabled(source: Source): boolean {
  return present(source.REDIS_URL) && present(source.DATABASE_URL);
}

// Starts the scheduler (its repeat ticks and the gap-recovery and account-discovery workers), then one worker per pull
// queue that routes the scheduler tick, the pull jobs of every platform and the extra jobs given for that queue.
export async function startPullQueues(
  runtime: SchedulerRuntime,
  scheduler: SchedulerHost,
  pull: PlatformPullHandlers<unknown>,
  extraJobs: Partial<Record<PullQueue, JobHandlers>> = {},
): Promise<Worker[]> {
  const workers = await scheduler.start();
  for (const queue of PULL_QUEUES) {
    const handlers = scheduler.scheduler.queueHandlers(queue, pull);
    const extra = extraJobs[queue];
    workers.push(
      runtime.startQueueWorker(
        queue,
        extra === undefined ? handlers : { ...handlers, jobs: { ...handlers.jobs, ...extra } },
      ),
    );
  }
  return workers;
}

export async function scheduleCreativeIdentity(runtime: Pick<WorkerRuntime, "queue">): Promise<void> {
  await runtime.queue("structure-sync").upsertJobScheduler(
    `${CREATIVE_IDENTITY_JOB}-schedule`,
    { every: CREATIVE_IDENTITY_EVERY_MS },
    {
      name: CREATIVE_IDENTITY_JOB,
      data: {},
    },
  );
}

// Runs the ai-attributes tick on its queue (every 5 minutes, spec 8.2). Without an LLM key the job stays off and says
// so once at start, so the rest of the pipeline runs without it.
export function startAiAttributes(
  runtime: Pick<WorkerRuntime, "startQueueWorker">,
  tick: Processor | null,
  logger: { warn(message: string): void },
): Worker | null {
  if (tick === null) {
    logger.warn("ai-attributes is off: set GEMINI_API_KEY or OPENAI_API_KEY to label Creatives");
    return null;
  }
  return runtime.startQueueWorker(AI_ATTRIBUTES_QUEUE, { tick });
}

// The enrichment-sync queue: the Ads Management sync tick, then an enrichment-apply job for what it staged
// (deduplicated, so a slow apply never stacks up), and the video analysis requests on their own 15 minute repeat. The
// worker always runs; without an Ads Management connection the sync and the requests report disabled, while apply still
// resolves staged rows whose Platform Media arrive later.
export async function startEnrichment(
  runtime: Pick<WorkerRuntime, "redis" | "startQueueWorker" | "queue">,
  wiring: Omit<EnrichmentSyncWiring, "redis">,
  jobs: { apply: Processor; videoAnalysis: Processor },
): Promise<Worker> {
  const worker = startEnrichmentSyncWorker(runtime, wiring, {
    jobs: { [ENRICHMENT_APPLY_JOB]: jobs.apply, [VIDEO_ANALYSIS_JOB]: jobs.videoAnalysis },
    afterTick: async () => {
      await runtime
        .queue(ENRICHMENT_SYNC_QUEUE)
        .add(ENRICHMENT_APPLY_JOB, {}, { deduplication: { id: ENRICHMENT_APPLY_JOB } });
    },
  });
  await runtime.queue(ENRICHMENT_SYNC_QUEUE).upsertJobScheduler(
    `${VIDEO_ANALYSIS_JOB}-schedule`,
    { every: VIDEO_ANALYSIS_EVERY_MS },
    {
      name: VIDEO_ANALYSIS_JOB,
      data: {},
    },
  );
  return worker;
}

// Repeat ticks only for the queues that got a worker in this process (watch report F1).
export async function syncServedSchedulers(
  runtime: Pick<WorkerRuntime, "registry">,
  workers: readonly Pick<Worker, "name">[],
): Promise<void> {
  const served = new Set(workers.map((worker) => worker.name));
  await runtime.registry.syncSchedulers(QUEUE_NAMES.filter((name) => served.has(name)));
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

// The ingestion pipeline of the workers process, wired to Redis, R2 and Postgres: the Meta pulls, the two Adjust queues
// (whose cohort-maturity batch triggers the Evaluation in data-core), the daily FX rates, Creative Identity, the AI
// Creative Attributes and the Ads Management enrichment (sync, apply, video analysis requests).
// Credential secrets are decrypted with the CREDENTIAL_ENCRYPTION_KEY the api encrypts them with.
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
  const jobLogger = observability.logger.child({ component: "jobs" });
  const scheduler = createSchedulerHost(runtime, {
    source,
    store: new PgSchedulerStore(pool),
    warn: (message, error) => {
      jobLogger.warn({ err: error }, message);
    },
  });
  const decrypt = (stored: string): string => cipher.decrypt(stored);
  const meta = buildMetaPullHandler({ sql: pool, decrypt, logger: clientLogger(observability) });
  let closeAdjust: () => Promise<void> = () => Promise.resolve();
  const startEnrichmentQueue = (sql: PgPool): Promise<Worker> => {
    const enrichmentLogger = observability.logger.child({ component: "enrichment" });
    const log = {
      info: (message: string) => {
        enrichmentLogger.info(message);
      },
      warn: (message: string) => {
        enrichmentLogger.warn(message);
      },
    };
    const settings = new PgAdsManagementSettingsSource(sql, decrypt, source, log);
    const apply = createEnrichmentApplyHandler(liveEnrichmentApplyDeps(sql, source, log));
    return startEnrichment(
      runtime,
      { settings, sql, logger: log },
      {
        apply: async () => {
          const result = await apply();
          if (result.processed > 0) log.info(`enrichment-apply ${JSON.stringify(result)}`);
          return result;
        },
        videoAnalysis: liveVideoAnalysisTick(sql, settings, source, log),
      },
    );
  };
  return {
    start: async () => {
      const creativeIdentity = createCreativeIdentityHandler(liveCreativeIdentityDeps(pool, source));
      const workers = await startPullQueues(
        runtime,
        scheduler,
        { meta },
        { "structure-sync": { [CREATIVE_IDENTITY_JOB]: creativeIdentity } },
      );
      await scheduleCreativeIdentity(runtime);
      const matchTokens = createAdjustAppSync({ store: new PgAdjustTokenStore(pool) });
      const adjust = startAdjustPullers({
        runtime,
        apps: new PgAdjustAppDirectory(pool),
        credentials: new PgAdjustCredentialStore(pool, decrypt),
        events: new RedisCohortBatchEvents(runtime.redis),
        countryCoverage: new PgAdjustCountryCoverage(pool),
        syncApps: async (apiToken) => {
          const outcome = await matchTokens(apiToken);
          if (outcome.status === "failed") jobLogger.warn({ outcome }, "adjust app token matching failed");
          else if (outcome.status === "synced") jobLogger.info({ outcome }, "adjust app tokens matched");
          return outcome;
        },
      });
      closeAdjust = () => adjust.close();
      workers.push(adjust.mmpHot, adjust.cohortMaturity);
      const fx = createFxDailyTick({
        store: new PgFxRateStore(pool),
        ...liveFxFetchers(),
        events: new RedisFxEventPublisher(runtime.redis),
        warn: (message) => {
          jobLogger.warn(message);
        },
      });
      workers.push(runtime.startQueueWorker("fx-daily", { tick: fx }));
      const attributesLogger = observability.logger.child({ component: "ai-attributes" });
      const attributesLog = {
        info: (message: string) => {
          attributesLogger.info(message);
        },
        warn: (message: string) => {
          attributesLogger.warn(message);
        },
      };
      const attributes = startAiAttributes(runtime, liveAiAttributesTick(pool, source, attributesLog), attributesLog);
      if (attributes !== null) workers.push(attributes);
      workers.push(await startEnrichmentQueue(pool));
      await syncServedSchedulers(runtime, workers);
      observability.logger.info({ queues: workers.map((worker) => worker.name) }, "ingestion pipeline started");
    },
    close: async () => {
      await closeAdjust();
      await runtime.close();
      await scheduler.close();
      await pool.end();
    },
  };
}
