import { UnrecoverableError, type Processor } from "bullmq";
import { z } from "zod";

import { reportingDateOf } from "./reporting-time";
import { planTierJobs } from "./tiers";
import { TODAY_QUEUE, VERIFY_JOB_NAME, type TodayJob, type TodayJobs, type TodayJobState } from "./today-jobs";
import { queueDefinition } from "../runtime/queue-registry";
import { scheduledAtOf } from "../runtime/scheduled-at";

import type { JobSink } from "./pull-jobs";
import type { DeliveryWatermark, SchedulerStore, TrackedAccount } from "./types";
import type { QueueWorkerHandlers } from "../runtime/worker-runtime";

export const VERIFY_DELAY_MS = 60_000;

export interface TodayCheckDeps {
  store: Pick<SchedulerStore, "trackedAccounts" | "deliveryWatermarks">;
  sink: JobSink;
  jobs: TodayJobs;
  everyMs: number;
  now: () => number;
  warn: (message: string) => void;
}

export interface LateAccount {
  platform: string;
  accountId: string;
  // "missing" has no pull at all; "dropped" is no longer pulled since its last job (credential error or untracked).
  state: TodayJobState | "missing" | "dropped";
  reason?: string;
}

export interface TodayCheckReport {
  // The delivery-today tick checked.
  slot: string;
  fresh: number;
  late: LateAccount[];
}

export interface TodayRepairReport extends TodayCheckReport {
  promoted: number;
  requeued: number;
}

export interface OutdatedCheck {
  status: "skipped";
  reason: "day-over";
}

// An account can have several jobs since the tick (the tick's, a retry from an earlier tick, one from gap-today). The
// one that says most about whether the data will come decides.
const STATE_ORDER: readonly TodayJobState[] = [
  "live",
  "retrying",
  "rate_limited",
  "done",
  "nothing_due",
  "rejected",
  "failed",
];

const verifySchema = z.object({ slotMs: z.number().int().positive() });

const keyOf = (platform: string, accountId: string): string => `${platform}|${accountId}`;

// The last delivery-today tick due before `atMs`, on the slots QueueRegistry.syncSchedulers gives it.
export function deliveryTodaySlotBefore(atMs: number, everyMs: number): number {
  const schedule = queueDefinition(TODAY_QUEUE).schedule;
  const offset = schedule.type === "every" ? (schedule.offsetMs ?? 0) % everyMs : 0;
  return Math.floor((atMs - offset - 1) / everyMs) * everyMs + offset;
}

// The accounts whose newest hour of the day was read at or after the slot. Older hours do not count: a pull of a few
// missing hours refreshes those and leaves the current one behind.
function freshAccountIds(watermarks: readonly DeliveryWatermark[], slotMs: number): Set<string> {
  const newest = new Map<string, DeliveryWatermark>();
  for (const row of watermarks) {
    const known = newest.get(row.adAccountId);
    if (known === undefined || row.reportingHour > known.reportingHour) newest.set(row.adAccountId, row);
  }
  return new Set([...newest.values()].filter((row) => (row.syncedAtMs ?? 0) >= slotMs).map((row) => row.adAccountId));
}

function decidingJobs(jobs: readonly TodayJob[]): Map<string, TodayJob> {
  const deciding = new Map<string, TodayJob>();
  for (const job of jobs) {
    const key = keyOf(job.platform, job.accountId);
    const known = deciding.get(key);
    if (known === undefined || STATE_ORDER.indexOf(job.state) < STATE_ORDER.indexOf(known.state)) {
      deciding.set(key, job);
    }
  }
  return deciding;
}

interface Inspection {
  report: TodayCheckReport;
  retrying: TodayJob[];
  unpulled: TrackedAccount[];
}

async function inspect(deps: TodayCheckDeps, slotMs: number, date: string): Promise<Inspection> {
  const accounts = await deps.store.trackedAccounts();
  // Jobs before Watermarks: a pull that lands in between is then seen as fresh rather than as missing.
  const jobs = decidingJobs(await deps.jobs.find(date, slotMs));
  const fresh = freshAccountIds(await deps.store.deliveryWatermarks(date, date), slotMs);
  const late: LateAccount[] = [];
  const retrying: TodayJob[] = [];
  const unpulled: TrackedAccount[] = [];
  let freshCount = 0;
  for (const account of accounts) {
    const key = keyOf(account.platform, account.externalId);
    const job = jobs.get(key);
    jobs.delete(key);
    if (fresh.has(account.id) || job?.state === "nothing_due") {
      freshCount += 1;
      continue;
    }
    if (job?.state === "retrying") retrying.push(job);
    if (job === undefined || job.state === "failed") unpulled.push(account);
    late.push({
      platform: account.platform,
      accountId: account.externalId,
      state: job?.state ?? "missing",
      ...(job?.reason === undefined ? {} : { reason: job.reason }),
    });
  }
  for (const job of jobs.values()) {
    late.push({
      platform: job.platform,
      accountId: job.accountId,
      state: "dropped",
      ...(job.reason === undefined ? {} : { reason: job.reason }),
    });
  }
  return { report: { slot: new Date(slotMs).toISOString(), fresh: freshCount, late }, retrying, unpulled };
}

// Runs shortly before outside callers read today's numbers. It finds the accounts the last delivery-today tick did not
// refresh and mends only those: a pull in backoff runs now, a pull that failed for good or was never queued is queued
// again. A pull that is running, rate limited, or was rejected by the platform is left alone, since another call would
// not help. The new job has the dedupe id of the tick's own, so the two never stack.
export async function repairToday(
  deps: TodayCheckDeps,
  scheduledAtMs: number,
): Promise<TodayRepairReport | OutdatedCheck> {
  const slotMs = deliveryTodaySlotBefore(scheduledAtMs, deps.everyMs);
  const date = reportingDateOf(slotMs);
  if (date !== reportingDateOf(deps.now())) {
    return { status: "skipped", reason: "day-over" };
  }
  const { report, retrying, unpulled } = await inspect(deps, slotMs, date);
  if (report.late.length > 0) {
    // Queued first, so the outcome is still checked when a repair below throws.
    await deps.jobs.verifyLater({ slotMs }, VERIFY_DELAY_MS);
  }
  const promoted = (await Promise.all(retrying.map((job) => deps.jobs.runNow(job.id)))).filter(Boolean).length;
  if (unpulled.length > 0) {
    await deps.sink.enqueue(planTierJobs(TODAY_QUEUE, unpulled, date, { ages: [0] }));
  }
  return { ...report, promoted, requeued: unpulled.length };
}

function describe(account: LateAccount): string {
  const reason = account.reason === undefined ? "" : `: ${account.reason}`;
  return `${account.platform}/${account.accountId} (${account.state}${reason})`;
}

// Looks once more after the repairs had time to run, and logs the accounts that are still behind.
export async function verifyToday(deps: TodayCheckDeps, slotMs: number): Promise<TodayCheckReport | OutdatedCheck> {
  const date = reportingDateOf(slotMs);
  if (date !== reportingDateOf(deps.now())) {
    return { status: "skipped", reason: "day-over" };
  }
  const { report } = await inspect(deps, slotMs, date);
  if (report.late.length > 0) {
    deps.warn(
      `today is not up to date for ${String(report.late.length)} ad accounts since the ${report.slot} tick: ` +
        report.late.map(describe).join(", "),
    );
  }
  return report;
}

export function todayCheckHandlers(deps: TodayCheckDeps): QueueWorkerHandlers {
  const verify: Processor = (job) => {
    const parsed = verifySchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(`invalid verify job data: ${parsed.error.message}`);
    }
    return verifyToday(deps, parsed.data.slotMs);
  };
  return {
    tick: (job) => repairToday(deps, scheduledAtOf(job, deps.now())),
    jobs: { [VERIFY_JOB_NAME]: verify },
  };
}
