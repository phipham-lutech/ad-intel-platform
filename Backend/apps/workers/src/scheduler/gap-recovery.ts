import { type SchedulerConfig } from "./config";
import { detectGaps, detectStaleDays, gapWindow, groupGapsByDate } from "./gap-detector";
import { deliveryJob, type JobSink, type PullJobSpec } from "./pull-jobs";
import { daysBetween, reportingDateOf, shiftDate } from "./reporting-time";
import { HOT_MAX_AGE_DAYS, lookbackTierOfAge } from "../runtime/lookback";

import type { SchedulerStore, TrackedAccount } from "./types";

export interface GapRecoveryDeps {
  store: SchedulerStore;
  sink: JobSink;
  config: SchedulerConfig;
  now: () => number;
}

export interface GapRecoveryReport {
  gapHours: number;
  jobs: number;
}

export interface GapTodayReport extends GapRecoveryReport {
  staleDays: number;
}

interface RecoveryDay {
  account: TrackedAccount;
  reportingDate: string;
  // Absent re-pulls the whole day.
  hours?: readonly number[];
}

const MINUTE_MS = 60_000;
const MIN_TODAY_GRACE_MINUTES = 20;

// Scans the Watermarks of T-0..T-30, the days the Hot and Stabilization tiers own (FR-ING-07). Every Gap hour is
// marked gap_retrying, so Data Health lists it, and one job per Ad Account and day goes back to the tier queue that
// owns that age, carrying the missing hours. The job has a dedupe id per account and day, so a job still waiting from
// the previous scan is not stacked. The newest day goes first and every job carries the priority of its day on the
// scale the tier uses (the younger the day, the lower the number): without one, BullMQ takes a job with no priority
// before any job that has one, so an old gap would run ahead of the fresh pulls.
export async function runGapRecovery(deps: GapRecoveryDeps): Promise<GapRecoveryReport> {
  const nowMs = deps.now();
  const today = reportingDateOf(nowMs);
  const accounts = await deps.store.trackedAccounts();
  if (accounts.length === 0) {
    return { gapHours: 0, jobs: 0 };
  }
  const window = gapWindow(today);
  await deps.store.dropSupersededHours(window.from, window.to);
  const watermarks = await deps.store.deliveryWatermarks(window.from, window.to);
  const gaps = detectGaps({ accounts, watermarks, today, nowMs, graceMs: deps.config.gapGraceMinutes * 60_000 });
  if (gaps.length === 0) {
    return { gapHours: 0, jobs: 0 };
  }
  await deps.store.markGapHours(gaps);
  const jobs = recoveryJobs(groupGapsByDate(gaps), today);
  await deps.sink.enqueue(jobs);
  return { gapHours: gaps.length, jobs: jobs.length };
}

// The same recovery for T-1..T-0 only, ticked far more often: today must never be missing. T-1 is in it so the last
// hours of a day are still watched after midnight. On top of the Gaps it re-pulls the days whose newest hours were last
// read before they ended (detectStaleDays), without marking them: their data is there, only not final. The grace
// lets the regular delivery-today tick pull a fresh hour first. The dedupe ids are those of the wider scan, so the two
// never stack a job for the same day.
export async function runGapToday(deps: GapRecoveryDeps): Promise<GapTodayReport> {
  const nowMs = deps.now();
  const today = reportingDateOf(nowMs);
  const from = shiftDate(today, -1);
  const accounts = await deps.store.trackedAccounts();
  if (accounts.length === 0) {
    return { gapHours: 0, staleDays: 0, jobs: 0 };
  }
  await deps.store.dropSupersededHours(from, today);
  const watermarks = await deps.store.deliveryWatermarks(from, today);
  const graceMs = Math.max(MIN_TODAY_GRACE_MINUTES * MINUTE_MS, deps.config.deliveryTodayEveryMs + 5 * MINUTE_MS);
  const scan = { accounts, watermarks, today, from, nowMs, graceMs };
  const gaps = detectGaps(scan);
  const stale = detectStaleDays(scan);
  if (gaps.length > 0) {
    await deps.store.markGapHours(gaps);
  }
  // A stale day is pulled whole, which covers its Gaps too.
  const days = new Map<string, RecoveryDay>();
  for (const day of [...groupGapsByDate(gaps), ...stale]) {
    days.set(`${day.account.id}|${day.reportingDate}`, day);
  }
  const jobs = recoveryJobs([...days.values()], today);
  if (jobs.length > 0) {
    await deps.sink.enqueue(jobs);
  }
  return { gapHours: gaps.length, staleDays: stale.length, jobs: jobs.length };
}

function recoveryJobs(days: readonly RecoveryDay[], today: string): PullJobSpec[] {
  return days
    .map((day) => ({ day, age: daysBetween(day.reportingDate, today) }))
    .sort((left, right) => left.age - right.age)
    .map(({ day, age }) => {
      const hot = lookbackTierOfAge(age) === "hot";
      const queue = age === 0 ? "delivery-today" : hot ? "delivery-hot" : "delivery-stabilize";
      const job = deliveryJob(queue, hot ? "hot" : "stabilization", day.account, day.reportingDate, {
        ...(day.hours === undefined ? {} : { hours: day.hours }),
        scope: "gap",
      });
      return { ...job, priority: hot ? age + 1 : age - HOT_MAX_AGE_DAYS };
    });
}
