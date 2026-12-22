import { COUNTRY_PLATFORMS, deliveryCountryJob, deliveryJob, structureJob, type PullJobSpec } from "./pull-jobs";
import { shiftDate } from "./reporting-time";
import { HOT_MAX_AGE_DAYS, STABILIZATION_MAX_AGE_DAYS } from "../runtime/lookback";

import type { TrackedAccount } from "./types";

export type TierQueue = "delivery-today" | "delivery-hot" | "delivery-stabilize" | "structure-sync";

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
const FOUR_HOURS_MS = 4 * HOUR_MS;

// What a hot tick pulls. Today every tick (15 minutes); yesterday once an hour; T-2 to T-7 once every 4 hours. Old
// days barely move, so repeating them every tick only fills data-core's queue and spends platform quota. Each window is
// the first tick of its period, which exists for any phase of a 15 minute repeat.
export function hotAgesAt(nowMs: number): number[] {
  // Age 0 has its own queue (delivery-today), so the hot queue starts at yesterday.
  const ages: number[] = [];
  if (nowMs % HOUR_MS < HOT_TICK_MS) ages.push(1);
  if (nowMs % FOUR_HOURS_MS < HOT_TICK_MS) {
    for (let age = 2; age <= HOT_MAX_AGE_DAYS; age += 1) ages.push(age);
  }
  return ages;
}

export function planTierJobs(
  queue: TierQueue,
  accounts: readonly TrackedAccount[],
  today: string,
  options: { country?: boolean; ages?: readonly number[] } = {},
): PullJobSpec[] {
  if (queue === "structure-sync") {
    return accounts.map((account) => structureJob(account, today));
  }
  const tier = queue === "delivery-today" || queue === "delivery-hot" ? "hot" : "stabilization";
  // delivery-today is only the freshest day: the other hot ages stay on delivery-hot.
  const [from, to] =
    queue === "delivery-today"
      ? [0, 0]
      : tier === "hot"
        ? [1, HOT_MAX_AGE_DAYS]
        : [HOT_MAX_AGE_DAYS + 1, STABILIZATION_MAX_AGE_DAYS];
  const span = to - from + 1;
  const wanted = options.ages === undefined ? null : new Set(options.ages);
  const ages: number[] = [];
  for (let age = from; age <= to; age += 1) {
    if (wanted === null || wanted.has(age)) ages.push(age);
  }
  const jobs: PullJobSpec[] = [];
  for (const age of ages) {
    const date = shiftDate(today, -age);
    for (const account of accounts) {
      jobs.push({ ...deliveryJob(queue, tier, account, date), priority: age - from + 1 });
    }
  }
  for (const age of options.country === true ? ages : []) {
    const date = shiftDate(today, -age);
    for (const account of accounts) {
      if (COUNTRY_PLATFORMS.has(account.platform)) {
        jobs.push({ ...deliveryCountryJob(queue, tier, account, date), priority: span + age - from + 1 });
      }
    }
  }
  return jobs;
}
