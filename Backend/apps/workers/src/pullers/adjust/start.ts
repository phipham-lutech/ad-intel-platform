import { FlowProducer, type Worker } from "bullmq";

import { createBatchCompleteHandler } from "./batch-complete";
import { BullBatchEnqueuer, BullPullEnqueuer } from "./bull-enqueuers";
import { COHORT_BATCH_JOB_NAME } from "./plan";
import { createAdjustPullHandler } from "./pull-handler";
import { RedisAdjustRefusedApps } from "./redis-refused-apps";
import { RedisAdjustVisibleApps } from "./redis-visible-apps";
import { createCohortMaturityTick, createMmpHotTick, createMmpTodayTick } from "./tick";
import { TICK_JOB_NAME } from "../../runtime/queue-registry";

import type { AppSyncOutcome } from "./app-sync";
import type {
  AdjustAppDirectory,
  AdjustCountryCoverage,
  AdjustCredentialStore,
  AdjustTokenSignal,
  CohortBatchEvents,
} from "./ports";
import type { WorkerRuntime } from "../../runtime";
import type { FetchLike } from "@adintel/platform-clients";

export interface AdjustPullerDeps {
  runtime: Pick<WorkerRuntime, "redis" | "queue" | "startQueueWorker">;
  apps: AdjustAppDirectory;
  credentials: AdjustCredentialStore;
  events: CohortBatchEvents;
  // Without it the cohort-maturity tick queues no by-country pull (T-8..D_max nor backfill).
  countryCoverage?: AdjustCountryCoverage;
  syncApps?: (apiToken: string) => Promise<AppSyncOutcome | undefined>;
  // Apps whose token an admin typed: read on every mmp-today tick, which then starts Cohort Maturity for them.
  pendingTokens?: AdjustTokenSignal;
  // Must match the prefix the runtime was created with, so the batch flow lands in the same queue keys.
  queuePrefix?: string;
  fetch?: FetchLike;
  cohortMaxWindowDays?: number;
  includeCreative?: boolean;
  rateLimitRetryMs?: number;
  clock?: () => Date;
}

export interface AdjustPullers {
  mmpToday: Worker;
  mmpHot: Worker;
  cohortMaturity: Worker;
  close(): Promise<void>;
}

// Starts the three Adjust queues: `mmp-today` (every 15 minutes, the cohort of T-0, then of T-7..T-1 on the first
// tick of an hour), `mmp-hot` (hourly, SKAN and the cohort by country of T-7..T-0) and `cohort-maturity` (02:00,
// T-8..D_max, and once more as soon as mmp-today matches a new Adjust app token). Each queue gets one worker that
// routes the tick, the pulls and, on cohort-maturity, the batch completion.
export function startAdjustPullers(deps: AdjustPullerDeps): AdjustPullers {
  const pull = {
    adjust: createAdjustPullHandler({
      credentials: deps.credentials,
      refusedApps: new RedisAdjustRefusedApps(deps.runtime.redis),
      visibleApps: new RedisAdjustVisibleApps(
        deps.runtime.redis,
        deps.fetch === undefined ? {} : { fetch: deps.fetch },
      ),
      ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
      ...(deps.includeCreative === undefined ? {} : { includeCreative: deps.includeCreative }),
      ...(deps.rateLimitRetryMs === undefined ? {} : { rateLimitRetryMs: deps.rateLimitRetryMs }),
    }),
  };
  const clock = deps.clock === undefined ? {} : { clock: deps.clock };
  const syncApps = deps.syncApps === undefined ? {} : { syncApps: deps.syncApps };
  const flow = new FlowProducer({
    connection: deps.runtime.redis,
    ...(deps.queuePrefix === undefined ? {} : { prefix: deps.queuePrefix }),
  });
  const cohortQueue = deps.runtime.queue("cohort-maturity");

  const mmpToday = deps.runtime.startQueueWorker("mmp-today", {
    pull,
    tick: createMmpTodayTick({
      apps: deps.apps,
      credentials: deps.credentials,
      pulls: new BullPullEnqueuer(deps.runtime.queue("mmp-today")),
      ...syncApps,
      ...clock,
      ...(deps.pendingTokens === undefined ? {} : { pendingTokens: deps.pendingTokens }),
      onTokensMatched: async (appIds) => {
        await cohortQueue.add(
          TICK_JOB_NAME,
          { queue: "cohort-maturity", ...(appIds.length === 0 ? {} : { appIds }) },
          { jobId: `tokens-matched-${String(Date.now())}` },
        );
      },
    }),
  });
  const mmpHot = deps.runtime.startQueueWorker("mmp-hot", {
    pull,
    tick: createMmpHotTick({
      apps: deps.apps,
      credentials: deps.credentials,
      pulls: new BullPullEnqueuer(deps.runtime.queue("mmp-hot")),
      ...clock,
    }),
  });
  const cohortMaturity = deps.runtime.startQueueWorker("cohort-maturity", {
    pull,
    tick: createCohortMaturityTick({
      apps: deps.apps,
      credentials: deps.credentials,
      batches: new BullBatchEnqueuer(flow, cohortQueue),
      ...(deps.countryCoverage === undefined
        ? {}
        : { pulls: new BullPullEnqueuer(cohortQueue), countryCoverage: deps.countryCoverage }),
      ...syncApps,
      ...(deps.cohortMaxWindowDays === undefined ? {} : { maxWindowDays: deps.cohortMaxWindowDays }),
      ...clock,
    }),
    jobs: { [COHORT_BATCH_JOB_NAME]: createBatchCompleteHandler({ events: deps.events }) },
  });
  return { mmpToday, mmpHot, cohortMaturity, close: () => flow.close() };
}
