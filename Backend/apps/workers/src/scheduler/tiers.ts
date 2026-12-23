import { COUNTRY_PLATFORMS, deliveryCountryJob, deliveryJob, structureJob, type PullJobSpec } from "./pull-jobs";
import { shiftDate } from "./reporting-time";
import { HOT_MAX_AGE_DAYS, STABILIZATION_MAX_AGE_DAYS } from "../runtime/lookback";
import { opensWindow } from "../runtime/scheduled-at";

import type { TrackedAccount } from "./types";

export type TierQueue = "delivery-today" | "delivery-hot" | "delivery-stabilize" | "structure-sync";

const HOUR_MS = 3_600_000;
const FOUR_HOURS_MS = 4 * HOUR_MS;
// delivery-hot ticks once an hour. BullMQ keeps an `every` repeat on the offset of its first tick, not on the hour, so
// exactly one tick of any 4 hours falls in the first hour of them.
export const HOT_TICK_MS = HOUR_MS;

// By-country is an aggregate that moves slower than the hourly rows, so it is pulled once an hour: on the first
// delivery-today tick of each hour (its interval is configurable, hence `todayTickMs`), on every hourly hot tick,
// and on every stabilization tick. `scheduledMs` is the slot the tick was due for and `ranMs` when it ran (see
// opensWindow); a tick that started late still counts as the first of its hour.
export function tierCarriesCountry(
  queue: TierQueue,
  scheduledMs: number,
  todayTickMs: number,
  ranMs: number = scheduledMs,
): boolean {
  if (queue === "delivery-today") return opensWindow(scheduledMs, ranMs, HOUR_MS, todayTickMs);
  return queue === "delivery-hot" || queue === "delivery-stabilize";
}

// Today comes first. A tier pulls the freshest day for every account before it pulls the older ones, and the by-country
// breakdown (an aggregate) after every delivery day. Each job also carries a priority (the younger the day, the lower
// the number) so that today still goes first when the queue holds a backlog from an earlier tick.
// What an hourly hot tick pulls: yesterday every tick, T-2 to T-7 on the first tick of every 4 hours. Old days barely
// move, so pulling them every hour only fills data-core's queue and spends platform quota. Today has its own queue.
export function hotAgesAt(scheduledMs: number, ranMs: number = scheduledMs): number[] {
  const ages = [1];
  if (opensWindow(scheduledMs, ranMs, FOUR_HOURS_MS, HOT_TICK_MS)) {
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
