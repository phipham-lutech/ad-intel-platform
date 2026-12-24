import { GAP_WINDOW_DAYS, hourlyRetentionDays, type SchedulerConfig } from "./config";
import { COUNTRY_PLATFORMS, deliveryCountryJob, deliveryJob, type PullJobSpec } from "./pull-jobs";
import { dateRange, daysBetween, shiftDate } from "./reporting-time";

import type { BackfillDay, BackfillKind, BackfillPlan, SeedRow, TrackedAccount } from "./types";

const HOURS_PER_DAY = 24;

// Backfill of a newly connected Ad Account (spec 7.5b): `backfillDays` back from today, starting on the day before the
// Gap window, because Hot and Stabilization already pull T-0..T-14 as soon as the account is tracked. Null when
// `backfillDays` ends inside that window, the default. A day the platform still serves by the hour is seeded as 24
// pending hours; an older day is seeded as one pending hour 0 row flagged hourly_unavailable, which the day totals will
// fill. A by-country day is always one hour 0 row.
export function buildBackfillPlan(
  account: TrackedAccount,
  today: string,
  config: SchedulerConfig,
  kind: BackfillKind = "delivery",
): BackfillPlan | null {
  const windowFrom = shiftDate(today, -config.backfillDays);
  const windowTo = shiftDate(today, -(GAP_WINDOW_DAYS + 1));
  const dates = dateRange(windowFrom, windowTo);
  if (dates.length === 0) {
    return null;
  }
  if (kind === "delivery_country") {
    const seeds = dates.map((date) => ({ reportingDate: date, reportingHour: 0, hourlyUnavailable: false }));
    return { kind, account, windowFrom, windowTo, seeds };
  }
  const retention = hourlyRetentionDays(config, account.platform);
  const seeds: SeedRow[] = [];
  for (const date of dates) {
    if (daysBetween(date, today) <= retention) {
      for (let hour = 0; hour < HOURS_PER_DAY; hour += 1) {
        seeds.push({ reportingDate: date, reportingHour: hour, hourlyUnavailable: false });
      }
    } else {
      seeds.push({ reportingDate: date, reportingHour: 0, hourlyUnavailable: true });
    }
  }
  return { kind, account, windowFrom, windowTo, seeds };
}

export function backfillKindsOf(account: TrackedAccount): BackfillKind[] {
  return COUNTRY_PLATFORMS.has(account.platform) ? ["delivery", "delivery_country"] : ["delivery"];
}

export function backfillJobs(days: readonly BackfillDay[]): PullJobSpec[] {
  return days.map((day) =>
    day.kind === "delivery_country"
      ? deliveryCountryJob("backfill", "backfill", day.account, day.reportingDate)
      : day.hourlyUnavailable
        ? deliveryJob("backfill", "backfill", day.account, day.reportingDate, { granularity: "daily" })
        : deliveryJob("backfill", "backfill", day.account, day.reportingDate, {
            granularity: "hourly",
            hours: day.hours,
          }),
  );
}

// One turn per Ad Account at a time, at most `perAccount` days each, so one big backfill neither floods the queue nor
// starves the other accounts. The days of an account keep the order they came in (delivery first, newest first).
export function interleaveByAccount(
  days: readonly BackfillDay[],
  perAccount = Number.POSITIVE_INFINITY,
): BackfillDay[] {
  const queues = new Map<string, BackfillDay[]>();
  for (const day of days) {
    queues.set(day.account.id, [...(queues.get(day.account.id) ?? []), day]);
  }
  const lists = [...queues.values()].map((list) => list.slice(0, perAccount));
  const ordered: BackfillDay[] = [];
  const total = lists.reduce((sum, list) => sum + list.length, 0);
  for (let round = 0; ordered.length < total; round += 1) {
    for (const list of lists) {
      const day = list[round];
      if (day) {
        ordered.push(day);
      }
    }
  }
  return ordered;
}
