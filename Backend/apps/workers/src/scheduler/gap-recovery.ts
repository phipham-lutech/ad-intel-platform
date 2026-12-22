import { type SchedulerConfig } from "./config";
import { detectGaps, gapWindow, groupGapsByDate } from "./gap-detector";
import { deliveryJob, type JobSink, type PullJobSpec } from "./pull-jobs";
import { daysBetween, reportingDateOf } from "./reporting-time";
import { HOT_MAX_AGE_DAYS, lookbackTierOfAge } from "../runtime/lookback";

import type { SchedulerStore } from "./types";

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
  const jobs: PullJobSpec[] = groupGapsByDate(gaps)
    .map((day) => ({ day, age: daysBetween(day.reportingDate, today) }))
    .sort((left, right) => left.age - right.age)
    .map(({ day, age }) => {
      const hot = lookbackTierOfAge(age) === "hot";
      const queue = age === 0 ? "delivery-today" : hot ? "delivery-hot" : "delivery-stabilize";
      const job = deliveryJob(
        queue,
        hot ? "hot" : "stabilization",
        day.account,
        day.reportingDate,
        { hours: day.hours, scope: "gap" },
      );
      return { ...job, priority: hot ? age + 1 : age - HOT_MAX_AGE_DAYS };
    });
  await deps.sink.enqueue(jobs);
  return { gapHours: gaps.length, jobs: jobs.length };
}
