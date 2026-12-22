import { deliveryJob, type JobSink, type PullJobSpec } from "./pull-jobs";
import { daysBetween, reportingDateOf, shiftDate } from "./reporting-time";
import { lookbackTierOfAge } from "../runtime/lookback";

import type { SchedulerConfig } from "./config";
import type { ReconciliationRun, SchedulerStore, SuspectHour } from "./types";

export interface ReconcileDeps {
  store: SchedulerStore;
  sink: JobSink;
  config: SchedulerConfig;
  now: () => number;
}

export interface ReconcileReport {
  reenqueued: number;
  windowFrom: string;
  windowTo: string;
  jobs: number;
}

// The reconciliation window T-1..T-7 (the day before today to seven days back). Adjust and Meta still restate recent
// days (attribution windows, late data), so the window reaches back to where a restatement is still likely.
export const RECONCILE_WINDOW_DAYS = 7;

// Re-pulls every hour the anomaly rules marked suspect, and then the whole reconciliation window of every tracked
// Ad Account. Nothing here writes data itself: it only pushes pull jobs that the existing pull handlers process. Those
// handlers already refuse to overwrite a stored value with an empty or failed response, so a failing source leaves the
// stored hours alone. A suspect hour is cleared by the writer only when the later pull looks normal.
export async function runReconciliation(deps: ReconcileDeps): Promise<ReconcileReport> {
  const today = reportingDateOf(deps.now());
  const windowFrom = shiftDate(today, -RECONCILE_WINDOW_DAYS);
  const windowTo = shiftDate(today, -1);

  const suspects = await deps.store.suspectHours(windowFrom, windowTo);
  const suspectJobs = groupSuspects(suspects).map((day) =>
    jobFor(day.account, day.reportingDate, day.hours, "suspect", today),
  );

  const accounts = await deps.store.trackedAccounts();
  const windowJobs: PullJobSpec[] = [];
  for (const account of accounts) {
    for (let age = 1; age <= RECONCILE_WINDOW_DAYS; age += 1) {
      windowJobs.push(jobFor(account, shiftDate(today, -age), undefined, "reconcile", today));
    }
  }

  const jobs = [...suspectJobs, ...windowJobs];
  if (jobs.length > 0) {
    await deps.sink.enqueue(jobs);
  }
  return { reenqueued: suspects.length, windowFrom, windowTo, jobs: jobs.length };
}

// Writes the outcome of one reconciliation pass. Changed and skipped counts come from the pull results later; this
// records what the pass asked for, so a run that enqueued nothing is still visible.
export async function recordReconcileRun(
  store: SchedulerStore,
  report: ReconcileReport,
  outcome: Pick<ReconciliationRun, "compared" | "changed" | "skipped" | "maxDelta">,
): Promise<void> {
  await store.recordReconciliation({ windowFrom: report.windowFrom, windowTo: report.windowTo, ...outcome });
}

interface SuspectDay {
  account: SuspectHour["account"];
  reportingDate: string;
  hours: number[];
}

function groupSuspects(suspects: readonly SuspectHour[]): SuspectDay[] {
  const byKey = new Map<string, SuspectDay>();
  for (const hour of suspects) {
    const key = `${hour.account.id}|${hour.reportingDate}`;
    const day = byKey.get(key) ?? { account: hour.account, reportingDate: hour.reportingDate, hours: [] };
    day.hours.push(hour.reportingHour);
    byKey.set(key, day);
  }
  return [...byKey.values()].map((day) => ({ ...day, hours: [...new Set(day.hours)].sort((a, b) => a - b) }));
}

function jobFor(
  account: Parameters<typeof deliveryJob>[2],
  date: string,
  hours: readonly number[] | undefined,
  scope: "suspect" | "reconcile",
  today: string,
): PullJobSpec {
  const age = daysBetween(date, today);
  const hot = lookbackTierOfAge(age) === "hot";
  const queue = age === 0 ? "delivery-today" : hot ? "delivery-hot" : "delivery-stabilize";
  return deliveryJob(queue, hot ? "hot" : "stabilization", account, date, {
    scope,
    ...(hours === undefined ? {} : { hours }),
  });
}
