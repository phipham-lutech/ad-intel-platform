import { scrubString } from "@adintel/shared";

import { DATE_RANGE_PLATFORMS, deliveryJob, type JobSink, type PullJobSpec } from "./pull-jobs";
import { daysBetween, reportingDateOf, shiftDate } from "./reporting-time";
import { planTierJobs, todayCountryJobs } from "./tiers";
import { lookbackTierOfAge } from "../runtime/lookback";

import type { SchedulerConfig } from "./config";
import type { ReconcileRequestScope, SchedulerStore, SuspectHour, TrackedAccount } from "./types";

export interface ReconcileDeps {
  store: SchedulerStore;
  sink: JobSink;
  config: SchedulerConfig;
  now: () => number;
}

export interface ReconcileScope {
  adAccountId?: string | undefined;
  // What a Data Health request asks for; the nightly pass has none.
  request?: ReconcileRequestScope | undefined;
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
// With an Ad Account id (a Data Health request for one account) only that account is re-pulled, and nothing at all when
// it is no longer pulled, exactly as the nightly pass would leave it out.
// A Data Health request pulls today and yesterday first and T-2..T-7 after them, newest day first; with scope 'today'
// it pulls today and nothing else. Today and yesterday use the jobs and dedupe ids of their own ticks, so one that is
// already waiting is not stacked.
export async function runReconciliation(deps: ReconcileDeps, scope: ReconcileScope = {}): Promise<ReconcileReport> {
  const { adAccountId, request } = scope;
  const nowMs = deps.now();
  const today = reportingDateOf(nowMs);
  const { windowFrom, windowTo } = reconcileWindow(nowMs, request);

  const accounts = await accountsToReconcile(deps.store, adAccountId);
  if (request === "today") {
    const jobs = todayJobs(accounts, today);
    if (jobs.length > 0) {
      await deps.sink.enqueue(jobs);
    }
    return { reenqueued: 0, windowFrom, windowTo, jobs: jobs.length };
  }
  const allSuspects = await deps.store.suspectHours(windowFrom, shiftDate(today, -1));
  const suspects =
    adAccountId === undefined
      ? allSuspects
      : allSuspects.filter((hour) => accounts.some((a) => a.id === hour.account.id));
  const suspectJobs = groupSuspects(suspects).map((day) =>
    jobFor(day.account, day.reportingDate, day.hours, "suspect", today),
  );

  const jobs =
    request === "window"
      ? [
          ...todayJobs(accounts, today),
          ...yesterdayJobs(accounts, today),
          ...[...olderJobs(accounts, today), ...suspectJobs].map((job) => byAge(job, today)),
        ]
      : [...suspectJobs, ...nightlyJobs(accounts, today)];
  if (jobs.length > 0) {
    await deps.sink.enqueue(jobs);
  }
  return { reenqueued: suspects.length, windowFrom, windowTo, jobs: jobs.length };
}

export function reconcileWindow(
  nowMs: number,
  request?: ReconcileRequestScope,
): { windowFrom: string; windowTo: string } {
  const today = reportingDateOf(nowMs);
  return {
    windowFrom: request === "today" ? today : shiftDate(today, -RECONCILE_WINDOW_DAYS),
    windowTo: request === undefined ? shiftDate(today, -1) : today,
  };
}

// Behind yesterday's totals (priority 1), ahead of the older days.
export const REQUESTED_COUNTRY_PRIORITY = 2;

function todayJobs(accounts: readonly TrackedAccount[], today: string): PullJobSpec[] {
  return [
    ...planTierJobs("delivery-today", accounts, today, { country: true, ages: [0] }),
    ...todayCountryJobs(accounts, today, REQUESTED_COUNTRY_PRIORITY),
  ];
}

// The hourly tick puts yesterday by country behind T-7. A request wants both newest days complete first, so here it
// only stands behind yesterday's totals: T-2 has the same priority but is enqueued later.
function yesterdayJobs(accounts: readonly TrackedAccount[], today: string): PullJobSpec[] {
  return planTierJobs("delivery-hot", accounts, today, { country: true, ages: [1] }).map((job) =>
    job.data.kind === "delivery_country" ? { ...job, priority: REQUESTED_COUNTRY_PRIORITY } : job,
  );
}

// For a platform of DATE_RANGE_PLATFORMS the job of yesterday reaches back to T-7 already.
function olderJobs(accounts: readonly TrackedAccount[], today: string): PullJobSpec[] {
  const jobs: PullJobSpec[] = [];
  const byDay = accounts.filter(({ platform }) => !DATE_RANGE_PLATFORMS.has(platform));
  for (let age = 2; age <= RECONCILE_WINDOW_DAYS; age += 1) {
    for (const account of byDay) {
      jobs.push(jobFor(account, shiftDate(today, -age), undefined, "reconcile", today));
    }
  }
  return jobs;
}

function nightlyJobs(accounts: readonly TrackedAccount[], today: string): PullJobSpec[] {
  const jobs: PullJobSpec[] = [];
  for (const account of accounts) {
    if (DATE_RANGE_PLATFORMS.has(account.platform)) {
      const dateFrom = shiftDate(today, -RECONCILE_WINDOW_DAYS);
      jobs.push(deliveryJob("delivery-hot", "hot", account, shiftDate(today, -1), { scope: "reconcile", dateFrom }));
      continue;
    }
    for (let age = 1; age <= RECONCILE_WINDOW_DAYS; age += 1) {
      jobs.push(jobFor(account, shiftDate(today, -age), undefined, "reconcile", today));
    }
  }
  return jobs;
}

// BullMQ takes a job without a priority before every job that has one, so the older days need one to stay behind
// yesterday. The numbers match those of the delivery-hot tick.
function byAge(job: PullJobSpec, today: string): PullJobSpec {
  return { ...job, priority: Math.max(1, daysBetween(job.data.date, today)) };
}

async function accountsToReconcile(store: SchedulerStore, adAccountId: string | undefined): Promise<TrackedAccount[]> {
  if (adAccountId === undefined) {
    return store.trackedAccounts();
  }
  const account = await store.trackedAccount(adAccountId);
  return account === null ? [] : [account];
}

// Writes one finished reconciliation pass, which is what Data Health reads as the last run. The pass only enqueues
// pulls and the pull handlers do not report back to it, so `compared` holds the day pulls it asked for and the changed
// and skipped counts stay 0 until the pull results are fed back. A run that enqueued nothing is still recorded, so a
// pass with nothing to do is told apart from one that never ran.
export async function recordReconcileRun(store: SchedulerStore, report: ReconcileReport): Promise<void> {
  await store.recordReconciliation({
    windowFrom: report.windowFrom,
    windowTo: report.windowTo,
    compared: report.jobs,
    changed: 0,
    skipped: 0,
    maxDelta: "0",
    status: "ok",
    error: null,
  });
}

// Writes a pass that threw as a 'failed' row with a short error, so Data Health shows the failure instead of the last
// clean run. Data Health shows the error to users, so tokens and secrets are scrubbed before it is stored.
export async function recordFailedReconcileRun(
  store: SchedulerStore,
  window: { windowFrom: string; windowTo: string },
  error: unknown,
): Promise<void> {
  await store.recordReconciliation({
    ...window,
    compared: 0,
    changed: 0,
    skipped: 0,
    maxDelta: "0",
    status: "failed",
    error: failedRunError(error),
  });
}

const MAX_ERROR_LENGTH = 500;

export function failedRunError(error: unknown): string {
  const message = error instanceof Error ? error.message : "unknown error";
  return scrubString(message).slice(0, MAX_ERROR_LENGTH);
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
