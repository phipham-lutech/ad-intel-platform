import { type SchedulerConfig } from "./config";
import { detectGaps, gapWindow, groupGapsByDate } from "./gap-detector";
import { deliveryJob, type JobSink, type PullJobSpec } from "./pull-jobs";
import { daysBetween, reportingDateOf } from "./reporting-time";
import { lookbackTierOfAge } from "../runtime/lookback";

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
// the previous scan is not stacked.
export async function runGapRecovery(deps: GapRecoveryDeps): Promise<GapRecoveryReport> {
  const nowMs = deps.now();
  const today = reportingDateOf(nowMs);
  // An idle account has no Spend, so a missing hour on it costs nothing; it is pulled on the slow lane instead.
  const accounts = (await deps.store.trackedAccounts(deps.config.idleAfterDays)).filter(
    (account) => account.idle !== true,
  );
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
    const hot = lookbackTierOfAge(daysBetween(day.reportingDate, today)) === "hot";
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
