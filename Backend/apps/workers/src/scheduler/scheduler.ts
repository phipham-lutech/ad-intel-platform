import { UnrecoverableError, type Processor } from "bullmq";
import { z } from "zod";

import { reconcileBackfill, type BackfillReport } from "./backfill";
import { guardPullHandlers } from "./credential-guard";
import { runAccountDiscovery, type AccountDiscoverySources, type DiscoveryReport } from "./discovery";
import { runGapRecovery, runGapToday, type GapRecoveryReport } from "./gap-recovery";
import { runHourSyncs, type HourSyncReport } from "./hour-sync";
import {
  REQUESTED_COUNTRY_PRIORITY,
  recordFailedReconcileRun,
  recordReconcileRun,
  reconcileWindow,
  runReconciliation,
  type ReconcileReport,
} from "./reconcile";
import { reportingDateOf } from "./reporting-time";
import {
  hotAgesAt,
  planTierJobs,
  structureAccountsAt,
  tierCarriesCountry,
  todayCountryJobs,
  type TierQueue,
} from "./tiers";
import { scheduledAtOf } from "../runtime/scheduled-at";

import type { SchedulerConfig } from "./config";
import type { JobSink } from "./pull-jobs";
import type { ReconcileRequestScope, SchedulerStore } from "./types";
import type { PlatformPullHandlers, PullHandler } from "../runtime/pull-processor";
import type { QueueName } from "../runtime/queue-registry";
import type { QueueWorkerHandlers } from "../runtime/worker-runtime";

export const PLAN_JOB_NAME = "plan";

export type SchedulerTickQueue =
  TierQueue | "gap-recovery" | "gap-today" | "account-discovery" | "reconciliation" | "reconcile-requests";

const TICK_QUEUES: readonly QueueName[] = [
  "delivery-today",
  "delivery-hot",
  "delivery-stabilize",
  "structure-sync",
  "gap-recovery",
  "gap-today",
  "account-discovery",
  "reconciliation",
  "reconcile-requests",
];

const planJobSchema = z.object({ adAccountId: z.uuid() });

export interface SchedulerDeps {
  store: SchedulerStore;
  sink: JobSink;
  config: SchedulerConfig;
  sources?: AccountDiscoverySources;
  now?: () => number;
  warn?: (message: string) => void;
}

export interface TierReport {
  jobs: number;
}

export interface GapTickReport {
  gaps: GapRecoveryReport;
  backfill: BackfillReport;
}

export interface Scheduler {
  tick(queue: SchedulerTickQueue): Processor;
  queueHandlers(queue: QueueName, pull?: PullHandler<unknown> | PlatformPullHandlers<unknown>): QueueWorkerHandlers;
  // `scheduledAtMs` is the slot the tick was due for (see scheduledAtOf); without it the tick counts as due now.
  runTier(queue: TierQueue, scheduledAtMs?: number): Promise<TierReport>;
  // Pulls the structure and today's delivery (and by-country where the platform has it) of one Ad Account that has
  // just started being tracked, ahead of the ticks.
  runAccountTracked(adAccountId: string): Promise<TierReport>;
  // Queues the pulls of the hours picked on the Data Health heatmap.
  runHourSyncs(): Promise<HourSyncReport>;
  runGapRecovery(): Promise<GapTickReport>;
  runBackfill(adAccountId?: string): Promise<BackfillReport>;
  runDiscovery(): Promise<DiscoveryReport>;
  runReconcile(adAccountId?: string): Promise<ReconcileReport>;
}

function isTickQueue(queue: QueueName): queue is SchedulerTickQueue {
  return TICK_QUEUES.includes(queue);
}

export function createScheduler(deps: SchedulerDeps): Scheduler {
  const now = deps.now ?? Date.now;
  const gapDeps = { store: deps.store, sink: deps.sink, config: deps.config, now };

  const { quotaLimitedPlatforms } = deps.config;

  // The 4 hour window of the older hot days follows the slot the tick was scheduled for, so a tick that starts
  // late does not lose it; the reporting day follows the clock, so a tick late past midnight pulls the new today.
  const runTier = async (queue: TierQueue, scheduledAtMs?: number): Promise<TierReport> => {
    const accounts = await deps.store.trackedAccounts();
    const nowMs = now();
    const slotMs = scheduledAtMs ?? nowMs;
    const today = reportingDateOf(nowMs);
    const structureSynced = queue === "structure-sync" ? await deps.store.structureSyncedAccounts(today) : null;
    const due =
      structureSynced === null
        ? accounts
        : structureAccountsAt(accounts, structureSynced, quotaLimitedPlatforms, slotMs, nowMs);
    const jobs = planTierJobs(queue, due, today, {
      country: tierCarriesCountry(queue),
      ...(queue === "delivery-hot" ? { ages: hotAgesAt(slotMs, nowMs) } : {}),
      ...(queue === "delivery-today" ? { ages: [0] } : {}),
      ...(structureSynced === null ? {} : { structureSynced }),
    });
    if (queue === "delivery-hot") {
      jobs.push(...todayCountryJobs(accounts, today));
    }
    if (jobs.length > 0) {
      await deps.sink.enqueue(jobs);
    }
    return { jobs: jobs.length };
  };

  // The account is read again rather than trusted from the notification: it may have been untracked since, or its
  // credential may not be active, and then nothing is pulled, exactly as the hourly tick would decide.
  const runAccountTracked = async (adAccountId: string): Promise<TierReport> => {
    const account = await deps.store.trackedAccount(adAccountId);
    if (account === null) {
      return { jobs: 0 };
    }
    const today = reportingDateOf(now());
    // Structure first, then today's delivery with the same dedupe ids as the delivery-today tick, so a tick that runs
    // at the same moment adds nothing.
    const jobs = [
      ...planTierJobs("structure-sync", [account], today),
      ...planTierJobs("delivery-today", [account], today, { country: true, ages: [0] }),
      ...todayCountryJobs([account], today, REQUESTED_COUNTRY_PRIORITY),
    ];
    await deps.sink.enqueue(jobs);
    return { jobs: jobs.length };
  };

  const runBackfill = (adAccountId?: string): Promise<BackfillReport> =>
    reconcileBackfill(gapDeps, adAccountId === undefined ? {} : { adAccountId });

  const runGap = async (): Promise<GapTickReport> => ({
    gaps: await runGapRecovery(gapDeps),
    backfill: await runBackfill(),
  });

  const runReconcile = async (adAccountId?: string, request?: ReconcileRequestScope): Promise<ReconcileReport> => {
    const reconcileDeps = { store: deps.store, sink: deps.sink, config: deps.config, now };
    const window = reconcileWindow(now(), request);
    let report: ReconcileReport;
    try {
      report = await runReconciliation(reconcileDeps, { adAccountId, request });
    } catch (error) {
      // The failed row is best effort: the store may be what failed, and BullMQ must still see the pass error.
      if (request !== "today") await recordFailedReconcileRun(deps.store, window, error).catch(() => undefined);
      throw error;
    }
    // Data Health shows the newest recorded pass as the last reconciliation. A today-only pull is not one, and
    // recording it would hide a nightly pass that failed.
    if (request !== "today") await recordReconcileRun(deps.store, report);
    return report;
  };

  // Takes one request the API queued from Data Health and runs it. The row is marked done or failed either way, so a
  // failing run never stays queued and blocks the next click.
  const runQueuedReconcile = async (): Promise<ReconcileReport | { status: "idle" }> => {
    const request = await deps.store.claimReconcileRequest();
    if (request === null) return { status: "idle" };
    try {
      // A request without an Ad Account covers every tracked one. Someone who presses the button wants the newest data,
      // so today and yesterday are pulled first; the nightly pass leaves today to its own ticks.
      const report = await runReconcile(request.adAccountId ?? undefined, request.scope);
      await deps.store.finishReconcileRequest(request.id, "done", null);
      return report;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      await deps.store.finishReconcileRequest(request.id, "failed", message);
      throw error;
    }
  };

  const hourSyncs = (): Promise<HourSyncReport> => runHourSyncs({ store: deps.store, sink: deps.sink, now });

  // The picked hours are normally queued by their notification; this tick catches up on a lost one. Neither kind of
  // request waits for the other: both run, and then the tick fails if one of them did.
  const runRequests = async (): Promise<ReconcileReport | { status: "idle" }> => {
    const [hours, reconcile] = await Promise.allSettled([hourSyncs(), runQueuedReconcile()]);
    if (reconcile.status === "rejected") throw reconcile.reason;
    if (hours.status === "rejected") throw hours.reason;
    return reconcile.value;
  };

  const runDiscovery = (): Promise<DiscoveryReport> =>
    runAccountDiscovery({
      store: deps.store,
      sources: deps.sources ?? {},
      config: deps.config,
      now,
      ...(deps.warn === undefined ? {} : { warn: deps.warn }),
    });

  const tick = (queue: SchedulerTickQueue): Processor => {
    switch (queue) {
      case "gap-recovery":
        return runGap;
      case "gap-today":
        return () => runGapToday(gapDeps);
      case "account-discovery":
        return runDiscovery;
      case "reconciliation":
        return () => runReconcile();
      case "reconcile-requests":
        return runRequests;
      default:
        return (job) => runTier(queue, scheduledAtOf(job, now()));
    }
  };

  const plan: Processor = async (job) => {
    const parsed = planJobSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(`invalid plan job data: ${parsed.error.message}`);
    }
    return reconcileBackfill(gapDeps, { adAccountId: parsed.data.adAccountId, force: true });
  };

  const queueHandlers: Scheduler["queueHandlers"] = (queue, pull) => {
    const handlers: QueueWorkerHandlers = {};
    if (pull) {
      handlers.pull = guardPullHandlers(deps.store, pull);
    }
    if (isTickQueue(queue)) {
      handlers.tick = tick(queue);
    }
    if (queue === "backfill") {
      handlers.jobs = { [PLAN_JOB_NAME]: plan };
    }
    return handlers;
  };

  return {
    tick,
    queueHandlers,
    runTier,
    runAccountTracked,
    runHourSyncs: hourSyncs,
    runGapRecovery: runGap,
    runBackfill,
    runDiscovery,
    runReconcile: (adAccountId) => runReconcile(adAccountId),
  };
}
