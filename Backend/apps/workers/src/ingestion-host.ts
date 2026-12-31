import { SecretCipher, type ClientLogger } from "@adintel/platform-clients";
import { shutdownGraceMs } from "@adintel/shared";
import { Pool } from "pg";

import { APP_BUNDLE_IDS_JOB, liveAppBundleIdsDeps, runAppBundleIds } from "./app-bundle-ids";
import { CREATIVE_IDENTITY_JOB, createCreativeIdentityHandler, liveCreativeIdentityDeps } from "./creative-identity";
import { CREDENTIAL_CHECK_QUEUE, liveCredentialCheckTick } from "./credential-check";
import { CREDENTIAL_RECOVERY_QUEUE, liveCredentialRecovery } from "./credential-recovery";
import { createEnrichmentApplyHandler, ENRICHMENT_APPLY_JOB, liveEnrichmentApplyDeps } from "./enrichment-apply";
import { AI_ATTRIBUTES_QUEUE, liveAiAttributesTick } from "./jobs/ai-attributes";
import {
  AI_INSIGHTS_JOB,
  AI_INSIGHTS_QUEUE,
  createAiInsightsHandler,
  liveAiInsightsDeps,
  startEvaluationListener,
  type EvaluationListener,
} from "./jobs/ai-insights";
import {
  createFxDailyTick,
  liveFxFetchers,
  PgFxRateStore,
  RedisFxEventPublisher,
  requestFxAtStart,
  requestFxRetry,
} from "./jobs/fx";
import { liveVideoFactsTick, VIDEO_FACTS_QUEUE } from "./jobs/video-facts";
import {
  createAdjustAppSync,
  PgAdjustAppDirectory,
  PgAdjustCountryCoverage,
  PgAdjustCredentialStore,
  PgAdjustTokenStore,
  RedisAdjustTokenSignal,
  RedisCohortBatchEvents,
  startAdjustPullers,
} from "./pullers/adjust";
import {
  ENRICHMENT_SYNC_QUEUE,
  PgAdsManagementSettingsSource,
  startEnrichmentSyncWorker,
  type EnrichmentSyncWiring,
} from "./pullers/ads-management";
import { createGooglePuller, sqlClientOf } from "./pullers/google";
import { buildMetaPullHandler } from "./pullers/meta/wiring";
import { createTiktokPuller, sqlClientOf as tiktokSqlClientOf } from "./pullers/tiktok";
import { CredentialRequestCounter, PgCredentialRequestSink } from "./runtime/credential-requests";
import { PgCheckedMarker } from "./runtime/pg-checked-marker";
import { PgRateLimitMarker } from "./runtime/pg-rate-limit-marker";
import { QUEUE_NAMES } from "./runtime/queue-registry";
import { createWorkerRuntime, type WorkerRuntime } from "./runtime/worker-runtime";
import { createAccountSources } from "./scheduler/account-sources";
import { createSchedulerHost, type SchedulerHost, type SchedulerRuntime } from "./scheduler/host";
import { PgSchedulerStore } from "./scheduler/pg-store";
import { liveValueCheck, VALUE_CHECK_QUEUE } from "./value-check";

import type { WorkersObservability } from "./observability/workers-observability";
import type { JobHandlers } from "./runtime/job-router";
import type { PlatformPullHandlers } from "./runtime/pull-processor";
import type { QueueName } from "./runtime/queue-registry";
import type { Processor, Worker } from "bullmq";
import type { Pool as PgPool } from "pg";

// Queues that carry the pull jobs of the pullers next to the scheduler tick (or the backfill plan job). A queue has one
// worker, so every platform handler of a queue is passed in the same startQueueWorker call.
export const PULL_QUEUES = [
  "delivery-today",
  "delivery-hot",
  "delivery-stabilize",
  "structure-sync",
  "backfill",
] as const satisfies readonly QueueName[];

export type PullQueue = (typeof PULL_QUEUES)[number];

// Creative Identity has no queue of its own in spec 8.2: it runs as a job on structure-sync, the queue that stores the
// Platform Media thumbnails it reads, on its own repeat next to the structure-sync tick.
export const CREATIVE_IDENTITY_EVERY_MS = 30 * 60_000;

// The bundle ID lookup shares structure-sync too: that is the queue that adds the Apps it completes.
export const APP_BUNDLE_IDS_EVERY_MS = 60 * 60_000;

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

export async function scheduleAppBundleIds(runtime: Pick<WorkerRuntime, "queue">): Promise<void> {
  await runtime
    .queue("structure-sync")
    .upsertJobScheduler(
      `${APP_BUNDLE_IDS_JOB}-schedule`,
      { every: APP_BUNDLE_IDS_EVERY_MS },
      { name: APP_BUNDLE_IDS_JOB, data: {} },
    );
}

// Runs the ai-attributes tick on its queue (every 5 minutes, spec 8.2). The live tick always exists: without an LLM key
// in Settings or the env it idles and says so once, and picks a key up on the next tick once one is saved.
export function startAiAttributes(runtime: Pick<WorkerRuntime, "startQueueWorker">, tick: Processor): Worker {
  return runtime.startQueueWorker(AI_ATTRIBUTES_QUEUE, { tick });
}

// Runs the video-facts tick on its own queue (every 5 minutes): a video takes up to a few minutes, so it must not
// share a worker with the enrichment sync. Without an LLM key it idles and picks one up on the next tick.
export function startVideoFacts(runtime: Pick<WorkerRuntime, "startQueueWorker">, tick: Processor): Worker {
  return runtime.startQueueWorker(VIDEO_FACTS_QUEUE, { tick });
}

// Checks on its own queue (every 5 minutes) that the workers can read every stored secret, and keeps the
// credential_error and ai_key_error alerts in step with the credentials and the AI keys.
export function startCredentialCheck(runtime: Pick<WorkerRuntime, "startQueueWorker">, tick: Processor): Worker {
  return runtime.startQueueWorker(CREDENTIAL_CHECK_QUEUE, { tick });
}

// Runs the ai-insights jobs. The queue has no clock: the evaluation listener adds a job when the daily Evaluation is
// stored (spec 8.2, AI-004).
export function startAiInsights(runtime: Pick<WorkerRuntime, "startQueueWorker">, handler: Processor): Worker {
  return runtime.startQueueWorker(AI_INSIGHTS_QUEUE, { tick: handler, jobs: { [AI_INSIGHTS_JOB]: handler } });
}

// The enrichment-sync queue: the Ads Management sync tick, then an enrichment-apply job for what it staged
// (deduplicated, so a slow apply never stacks up). The worker always runs; without an Ads Management connection the
// sync reports disabled, while apply still resolves staged rows whose Platform Media arrive later.
export function startEnrichment(
  runtime: Pick<WorkerRuntime, "redis" | "startQueueWorker" | "queue">,
  wiring: Omit<EnrichmentSyncWiring, "redis">,
  jobs: { apply: Processor },
): Worker {
  return startEnrichmentSyncWorker(runtime, wiring, {
    jobs: { [ENRICHMENT_APPLY_JOB]: jobs.apply },
    afterTick: async () => {
      await runtime
        .queue(ENRICHMENT_SYNC_QUEUE)
        .add(ENRICHMENT_APPLY_JOB, {}, { deduplication: { id: ENRICHMENT_APPLY_JOB } });
    },
  });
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

// The ingestion pipeline of the workers process, wired to Redis, R2 and Postgres: the Meta and Google pulls, the three
// Adjust queues (whose cohort-maturity batch triggers the Evaluation in data-core), the daily FX rates, Creative
// Identity, the AI Creative Attributes, the video facts of the videos behind them, the AI Insights that follow each
// daily Evaluation and the Ads Management enrichment (sync, apply).
// Credential secrets are decrypted with the CREDENTIAL_ENCRYPTION_KEY the api encrypts them with.
export function createIngestionHost(observability: WorkersObservability, source: Source = process.env): IngestionHost {
  const key = source.CREDENTIAL_ENCRYPTION_KEY;
  if (!present(key)) {
    throw new Error("CREDENTIAL_ENCRYPTION_KEY is required to run the pullers");
  }
  const cipher = new SecretCipher(key);
  const pool = new Pool({ connectionString: source.DATABASE_URL, max: 8 });
  const jobLogger = observability.logger.child({ component: "jobs" });
  const runtime = createWorkerRuntime({
    source,
    observability,
    closeGraceMs: shutdownGraceMs(source),
    unchanged: new PgCheckedMarker(pool),
    rateLimited: new PgRateLimitMarker(pool, (message, error) => {
      jobLogger.warn({ err: error }, message);
    }),
  });
  pool.on("error", (error) => {
    observability.logger.error({ err: error }, "postgres pool error");
  });
  const requests = new CredentialRequestCounter(new PgCredentialRequestSink(pool), {
    warn: (message, error) => {
      jobLogger.warn({ err: error }, message);
    },
  });
  const counted = requests.fetchFor();
  const decrypt = (stored: string): string => cipher.decrypt(stored);
  const scheduler = createSchedulerHost(runtime, {
    source,
    store: new PgSchedulerStore(pool),
    sources: createAccountSources({ encryptionKey: key, fetch: counted }),
    warn: (message, error) => {
      jobLogger.warn({ err: error }, message);
    },
  });
  const meta = buildMetaPullHandler({
    sql: pool,
    decrypt,
    fetchImpl: counted,
    logger: clientLogger(observability),
  });
  const google = createGooglePuller({
    sql: sqlClientOf(pool),
    encryptionKey: key,
    fetch: counted,
    logger: clientLogger(observability),
  });
  const tiktok = createTiktokPuller({
    sql: tiktokSqlClientOf(pool),
    encryptionKey: key,
    fetch: counted,
    warn: (message) => {
      jobLogger.warn(message);
    },
  });
  let closeAdjust: () => Promise<void> = () => Promise.resolve();
  let evaluations: EvaluationListener | undefined;
  const startInsights = (): Worker => {
    const insightsLogger = observability.logger.child({ component: "ai-insights" });
    const log = {
      info: (message: string) => {
        insightsLogger.info(message);
      },
      warn: (message: string) => {
        insightsLogger.warn(message);
      },
    };
    const handler = createAiInsightsHandler(liveAiInsightsDeps(pool, log, source));
    const worker = startAiInsights(runtime, async (job) => {
      const result = await handler(job);
      log.info(`ai-insights ${JSON.stringify(result)}`);
      return result;
    });
    evaluations = startEvaluationListener({
      redis: runtime.redis,
      queue: runtime.queue(AI_INSIGHTS_QUEUE),
      logger: log,
    });
    return worker;
  };
  const startEnrichmentQueue = (sql: PgPool): Worker => {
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
      { settings, sql, logger: log, fetchImpl: requests.fetchFor(() => settings.servedId) },
      {
        apply: async () => {
          const result = await apply();
          if (result.processed > 0) log.info(`enrichment-apply ${JSON.stringify(result)}`);
          return result;
        },
      },
    );
  };
  return {
    start: async () => {
      requests.start();
      const creativeIdentity = createCreativeIdentityHandler(liveCreativeIdentityDeps(pool, source));
      const adjustCredentials = new PgAdjustCredentialStore(pool, decrypt);
      const adjustFetch = requests.fetchFor(() => adjustCredentials.servedId);
      const warnBundleIds = (message: string, error: unknown): void => {
        jobLogger.warn({ err: error }, message);
      };
      const bundleIds = liveAppBundleIdsDeps(pool, adjustCredentials, warnBundleIds, adjustFetch);
      const appBundleIds = async (): Promise<unknown> => {
        const result = await runAppBundleIds(bundleIds);
        if (result.saved > 0) jobLogger.info({ result }, "app bundle ids saved");
        if (result.unknown.length > 0) jobLogger.warn({ result }, "iOS apps without a bundle id");
        return result;
      };
      const workers = await startPullQueues(
        runtime,
        scheduler,
        { meta, google, tiktok },
        { "structure-sync": { [CREATIVE_IDENTITY_JOB]: creativeIdentity, [APP_BUNDLE_IDS_JOB]: appBundleIds } },
      );
      await scheduleCreativeIdentity(runtime);
      await scheduleAppBundleIds(runtime);
      const matchTokens = createAdjustAppSync({ store: new PgAdjustTokenStore(pool), fetch: adjustFetch });
      const adjust = startAdjustPullers({
        runtime,
        apps: new PgAdjustAppDirectory(pool),
        credentials: adjustCredentials,
        fetch: adjustFetch,
        events: new RedisCohortBatchEvents(runtime.redis),
        countryCoverage: new PgAdjustCountryCoverage(pool),
        pendingTokens: new RedisAdjustTokenSignal(runtime.redis),
        syncApps: async (apiToken) => {
          const outcome = await matchTokens(apiToken);
          if (outcome.status === "failed") jobLogger.warn({ outcome }, "adjust app token matching failed");
          else if (outcome.status === "synced") jobLogger.info({ outcome }, "adjust app tokens matched");
          return outcome;
        },
      });
      closeAdjust = () => adjust.close();
      workers.push(adjust.mmpToday, adjust.mmpHot, adjust.cohortMaturity);
      const warnFx = (message: string): void => {
        jobLogger.warn(message);
      };
      const fx = createFxDailyTick(
        {
          store: new PgFxRateStore(pool),
          ...liveFxFetchers(),
          events: new RedisFxEventPublisher(runtime.redis),
          warn: warnFx,
        },
        () => requestFxRetry(runtime),
      );
      workers.push(runtime.startQueueWorker("fx-daily", { tick: fx }));
      workers.push(
        runtime.startQueueWorker(
          VALUE_CHECK_QUEUE,
          liveValueCheck({
            runtime,
            pool,
            encryptionKey: key,
            source,
            fetch: counted,
            warn: (message) => {
              jobLogger.warn(message);
            },
          }),
        ),
      );
      workers.push(
        runtime.startQueueWorker(
          CREDENTIAL_RECOVERY_QUEUE,
          liveCredentialRecovery({
            pool,
            encryptionKey: key,
            fetch: counted,
            info: (message) => {
              jobLogger.info(message);
            },
          }),
        ),
      );
      const attributesLogger = observability.logger.child({ component: "ai-attributes" });
      const attributesLog = {
        info: (message: string) => {
          attributesLogger.info(message);
        },
        warn: (message: string) => {
          attributesLogger.warn(message);
        },
      };
      workers.push(startAiAttributes(runtime, liveAiAttributesTick(pool, source, attributesLog)));
      const videoFactsLogger = observability.logger.child({ component: "video-facts" });
      workers.push(
        startVideoFacts(
          runtime,
          liveVideoFactsTick(
            pool,
            source,
            decrypt,
            {
              info: (message) => {
                videoFactsLogger.info(message);
              },
              warn: (message) => {
                videoFactsLogger.warn(message);
              },
            },
            counted,
          ),
        ),
      );
      workers.push(startInsights());
      workers.push(startEnrichmentQueue(pool));
      const credentialLogger = observability.logger.child({ component: CREDENTIAL_CHECK_QUEUE });
      workers.push(
        startCredentialCheck(
          runtime,
          liveCredentialCheckTick(pool, decrypt, {
            info: (message) => {
              credentialLogger.info(message);
            },
            warn: (message) => {
              credentialLogger.warn(message);
            },
          }),
        ),
      );
      await syncServedSchedulers(runtime, workers);
      await requestFxAtStart(runtime, warnFx);
      observability.logger.info({ queues: workers.map((worker) => worker.name) }, "ingestion pipeline started");
    },
    close: async () => {
      await evaluations?.close();
      await closeAdjust();
      await runtime.close();
      await scheduler.close();
      await requests.close();
      await pool.end();
    },
  };
}
