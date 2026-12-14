import { HOT_MAX_AGE_DAYS, type SchedulerConfig } from "./config";
import { detectGaps, gapWindow, groupGapsByDate } from "./gap-detector";
import { deliveryJob, type JobSink, type PullJobSpec } from "./pull-jobs";
import { daysBetween, reportingDateOf } from "./reporting-time";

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

// Scans the Watermarks of the last 7 days (FR-ING-07). Every Gap hour is marked gap_retrying, so Data Health lists it,
// and one job per Ad Account and day goes back to the tier queue that owns that age, carrying the missing hours. The
// job has a dedupe id per account and day, so a job still waiting from the previous scan is not stacked.
export async function runGapRecovery(deps: GapRecoveryDeps): Promise<GapRecoveryReport> {
  const nowMs = deps.now();
  const today = reportingDateOf(nowMs);
  const accounts = await deps.store.trackedAccounts();
  if (accounts.length === 0) {
    return { gapHours: 0, jobs: 0 };
  }
  const window = gapWindow(today);
  const watermarks = await deps.store.deliveryWatermarks(window.from, window.to);
  const gaps = detectGaps({ accounts, watermarks, today, nowMs, graceMs: deps.config.gapGraceMinutes * 60_000 });
  if (gaps.length === 0) {
    return { gapHours: 0, jobs: 0 };
  }
  await deps.store.markGapHours(gaps);
  const jobs: PullJobSpec[] = groupGapsByDate(gaps).map((day) => {
    const hot = daysBetween(day.reportingDate, today) <= HOT_MAX_AGE_DAYS;
    return deliveryJob(
      hot ? "delivery-hot" : "delivery-stabilize",
      hot ? "hot" : "stabilization",
      day.account,
      day.reportingDate,
      {
        hours: day.hours,
        scope: "gap",
      },
    );
  });
  await deps.sink.enqueue(jobs);
  return { gapHours: gaps.length, jobs: jobs.length };
}
