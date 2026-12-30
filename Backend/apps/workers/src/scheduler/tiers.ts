import {
  COUNTRY_ON_TODAY_QUEUE,
  COUNTRY_PLATFORMS,
  DATE_RANGE_PLATFORMS,
  deliveryCountryJob,
  deliveryJob,
  structureJob,
  type PullJobSpec,
} from "./pull-jobs";
import { shiftDate } from "./reporting-time";
import { HOT_MAX_AGE_DAYS, STABILIZATION_MAX_AGE_DAYS } from "../runtime/lookback";
import { opensWindow } from "../runtime/scheduled-at";

import type { TrackedAccount } from "./types";

export type TierQueue = "delivery-today" | "delivery-hot" | "delivery-stabilize" | "structure-sync";

const HOUR_MS = 3_600_000;
const FOUR_HOURS_MS = 4 * HOUR_MS;
// delivery-hot ticks once an hour, on a fixed minute (its offset in QUEUE_DEFINITIONS), so exactly one tick of any 4
// hours falls in the first hour of them.
export const HOT_TICK_MS = HOUR_MS;

// Every delivery tick also pulls its days by country, queued after all the delivery pulls of the tick. On
// delivery-today that is only the platforms of COUNTRY_ON_TODAY_QUEUE; todayCountryJobs has the rest.
export function tierCarriesCountry(queue: TierQueue): boolean {
  return queue !== "structure-sync";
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

// The accounts whose structure an hourly structure-sync tick reads. On a platform short of daily quota an account that
// has it for today is only read again on the first tick of every 4 hours.
export function structureAccountsAt(
  accounts: readonly TrackedAccount[],
  synced: ReadonlySet<string>,
  quotaLimited: ReadonlySet<string>,
  scheduledMs: number,
  ranMs: number = scheduledMs,
): TrackedAccount[] {
  const refreshAll = opensWindow(scheduledMs, ranMs, FOUR_HOURS_MS, HOUR_MS);
  return accounts.filter(({ id, platform }) => refreshAll || !quotaLimited.has(platform) || !synced.has(id));
}

// The structure of an account not read yet today goes before one that only gets its hourly refresh.
const STRUCTURE_FIRST_PRIORITY = 1;
const STRUCTURE_REFRESH_PRIORITY = 3;

// `ages` picks the days of a platform that is pulled day by day. A platform of DATE_RANGE_PLATFORMS gets all the older
// days of the tier in one job whatever the ages are, since leaving some out saves nothing.
export function planTierJobs(
  queue: TierQueue,
  accounts: readonly TrackedAccount[],
  today: string,
  options: { country?: boolean; ages?: readonly number[]; structureSynced?: ReadonlySet<string> } = {},
): PullJobSpec[] {
  if (queue === "structure-sync") {
    const synced = options.structureSynced ?? new Set<string>();
    const first = accounts.filter((account) => !synced.has(account.id));
    const refresh = accounts.filter((account) => synced.has(account.id));
    return [
      ...first.map((account) => ({ ...structureJob(account, today), priority: STRUCTURE_FIRST_PRIORITY })),
      ...refresh.map((account) => ({ ...structureJob(account, today), priority: STRUCTURE_REFRESH_PRIORITY })),
    ];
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
  const inRange = (account: TrackedAccount): boolean =>
    queue !== "delivery-today" && DATE_RANGE_PLATFORMS.has(account.platform);
  const ranged = accounts.filter(inRange);
  const byDay = accounts.filter((account) => !inRange(account));
  const [newest, oldest] = [shiftDate(today, -from), shiftDate(today, -to)];
  const jobs: PullJobSpec[] = ranged.map((account) => ({
    ...deliveryJob(queue, tier, account, newest, { dateFrom: oldest }),
    priority: 1,
  }));
  for (const age of ages) {
    const date = shiftDate(today, -age);
    for (const account of byDay) {
      jobs.push({ ...deliveryJob(queue, tier, account, date), priority: age - from + 1 });
    }
  }
  const withCountry = queue === "delivery-today" ? COUNTRY_ON_TODAY_QUEUE : COUNTRY_PLATFORMS;
  if (options.country !== true) {
    return jobs;
  }
  for (const account of ranged.filter(({ platform }) => withCountry.has(platform))) {
    jobs.push({ ...deliveryCountryJob(queue, tier, account, newest, oldest), priority: span + 1 });
  }
  for (const age of ages) {
    const date = shiftDate(today, -age);
    for (const account of byDay) {
      if (withCountry.has(account.platform)) {
        jobs.push({ ...deliveryCountryJob(queue, tier, account, date), priority: span + age - from + 1 });
      }
    }
  }
  return jobs;
}

// After every delivery day of the tick (T-1 to T-7), level with yesterday by country.
export const TODAY_COUNTRY_PRIORITY = HOT_MAX_AGE_DAYS + 1;

// Today by country for the platforms that keep it off delivery-today. delivery-hot leaves part of every platform quota
// to today's totals, so this pull waits for them and never the other way round.
export function todayCountryJobs(
  accounts: readonly TrackedAccount[],
  today: string,
  priority: number = TODAY_COUNTRY_PRIORITY,
): PullJobSpec[] {
  return accounts
    .filter(({ platform }) => COUNTRY_PLATFORMS.has(platform) && !COUNTRY_ON_TODAY_QUEUE.has(platform))
    .map((account) => ({ ...deliveryCountryJob("delivery-hot", "hot", account, today), priority }));
}
