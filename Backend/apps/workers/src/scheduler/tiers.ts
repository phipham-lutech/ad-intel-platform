import { COUNTRY_PLATFORMS, deliveryCountryJob, deliveryJob, structureJob, type PullJobSpec } from "./pull-jobs";
import { shiftDate } from "./reporting-time";
import { HOT_MAX_AGE_DAYS, STABILIZATION_MAX_AGE_DAYS } from "../runtime/lookback";

import type { TrackedAccount } from "./types";

export type TierQueue = "delivery-hot" | "delivery-stabilize" | "structure-sync";

const HOT_TICK_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;

// The by-country pull of T-0..T-7 runs hourly, not every 15 minutes: only the first hot tick of an hour carries it.
// BullMQ starts an `every` repeat on a multiple of its interval, so that tick lands in the first quarter of the hour.
export function tierCarriesCountry(queue: TierQueue, nowMs: number): boolean {
  if (queue === "delivery-hot") {
    return nowMs % HOUR_MS < HOT_TICK_MS;
  }
  return queue === "delivery-stabilize";
}

// Today comes first. A tier pulls the freshest day for every account before it pulls the older ones, and the by-country
// breakdown (an aggregate) after every delivery day. Each job also carries a priority (the younger the day, the lower
// the number) so that today still goes first when the queue holds a backlog from an earlier tick.
export function planTierJobs(
  queue: TierQueue,
  accounts: readonly TrackedAccount[],
  today: string,
  options: { country?: boolean } = {},
): PullJobSpec[] {
  if (queue === "structure-sync") {
    return accounts.map((account) => structureJob(account, today));
  }
  const tier = queue === "delivery-hot" ? "hot" : "stabilization";
  const [from, to] = tier === "hot" ? [0, HOT_MAX_AGE_DAYS] : [HOT_MAX_AGE_DAYS + 1, STABILIZATION_MAX_AGE_DAYS];
  const span = to - from + 1;
  const jobs: PullJobSpec[] = [];
  for (let age = from; age <= to; age += 1) {
    const date = shiftDate(today, -age);
    for (const account of accounts) {
      jobs.push({ ...deliveryJob(queue, tier, account, date), priority: age - from + 1 });
    }
  }
  for (let age = from; options.country === true && age <= to; age += 1) {
    const date = shiftDate(today, -age);
    for (const account of accounts) {
      if (COUNTRY_PLATFORMS.has(account.platform)) {
        jobs.push({ ...deliveryCountryJob(queue, tier, account, date), priority: span + age - from + 1 });
      }
    }
  }
  return jobs;
}
