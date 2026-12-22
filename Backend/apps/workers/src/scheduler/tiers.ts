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

export function planTierJobs(
  queue: TierQueue,
  accounts: readonly TrackedAccount[],
  today: string,
  options: { country?: boolean } = {},
): PullJobSpec[] {
  const jobs: PullJobSpec[] = [];
  for (const account of accounts) {
    if (queue === "structure-sync") {
      jobs.push(structureJob(account, today));
      continue;
    }
    const tier = queue === "delivery-hot" ? "hot" : "stabilization";
    const [from, to] = tier === "hot" ? [0, HOT_MAX_AGE_DAYS] : [HOT_MAX_AGE_DAYS + 1, STABILIZATION_MAX_AGE_DAYS];
    const country = options.country === true && COUNTRY_PLATFORMS.has(account.platform);
    for (let age = from; age <= to; age += 1) {
      jobs.push(deliveryJob(queue, tier, account, shiftDate(today, -age)));
    }
    for (let age = from; country && age <= to; age += 1) {
      jobs.push(deliveryCountryJob(queue, tier, account, shiftDate(today, -age)));
    }
  }
  return jobs;
}
