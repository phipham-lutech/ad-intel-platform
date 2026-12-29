import { deliveryJob, type JobSink, type PullJobSpec } from "./pull-jobs";
import { daysBetween, reportingDateOf } from "./reporting-time";
import { lookbackTierOfAge } from "../runtime/lookback";

import type { HourSyncRequest, SchedulerStore, TrackedAccount } from "./types";

// The channel the hour_sync_requests trigger notifies; it carries no payload.
export const HOUR_SYNC_CHANNEL = "hour_sync_requested";

export interface HourSyncDeps {
  store: Pick<SchedulerStore, "openHourSyncs" | "finishHourSyncs" | "trackedAccounts">;
  sink: JobSink;
  now: () => number;
}

export interface HourSyncReport {
  jobs: number;
}

interface PickedDay {
  adAccountId: string;
  date: string;
  hours: Set<number>;
}

function mergeByDay(requests: readonly HourSyncRequest[]): PickedDay[] {
  const days = new Map<string, PickedDay>();
  for (const { adAccountId, reportingDate, hours } of requests) {
    const key = `${adAccountId}|${reportingDate}`;
    const day = days.get(key) ?? { adAccountId, date: reportingDate, hours: new Set<number>() };
    for (const hour of hours) day.hours.add(hour);
    days.set(key, day);
  }
  return [...days.values()];
}

// Forced, because a held hour is only examined again when its payload is ingested, also an unchanged one. Without a
// priority, because BullMQ takes such a job before every job that has one. The hours are part of the dedupe id: a
// second selection of the same day is a pull of its own.
function pickedJob(account: TrackedAccount, day: PickedDay, today: string): PullJobSpec {
  const age = daysBetween(day.date, today);
  const hours = [...day.hours].sort((a, b) => a - b);
  const scope = `picked-${hours.join(".")}`;
  const hot = lookbackTierOfAge(age) === "hot";
  const queue = age <= 0 ? "delivery-today" : hot ? "delivery-hot" : "delivery-stabilize";
  const job = deliveryJob(queue, hot ? "hot" : "stabilization", account, day.date, { hours, scope });
  return { ...job, data: { ...job.data, force: true } };
}

// Queues one pull per Ad Account and day for the hours picked on the Data Health heatmap. The rows are marked only once
// the pulls are queued, so a failure leaves them to the next tick; two runs that read the same rows meet in the dedupe
// id. An Ad Account that is not pulled at all (untracked, or its credential is not active) is marked without a pull.
export async function runHourSyncs(deps: HourSyncDeps): Promise<HourSyncReport> {
  const requests = await deps.store.openHourSyncs();
  if (requests.length === 0) return { jobs: 0 };
  const accounts = new Map((await deps.store.trackedAccounts()).map((account) => [account.id, account]));
  const today = reportingDateOf(deps.now());
  const jobs = mergeByDay(requests).flatMap((day) => {
    const account = accounts.get(day.adAccountId);
    return account === undefined ? [] : [pickedJob(account, day, today)];
  });
  if (jobs.length > 0) await deps.sink.enqueue(jobs);
  await deps.store.finishHourSyncs(requests.map((request) => request.id));
  return { jobs: jobs.length };
}
