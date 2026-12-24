import { completedReportingHours, reportingDayStart, type ZoneClock } from "../pullers/google/reporting-window";

import type { WatermarkStatus } from "../scheduler/types";

const HOUR_MS = 3_600_000;

export const METRICS = ["spend", "impressions", "clicks"] as const;
export type Metric = (typeof METRICS)[number];
export type Totals = Record<Metric, number>;

// One hour of the Ad Account as the platform labels it. `startsMs` has no instant when the clocks skipped the hour and
// two when they repeated it.
export interface PlatformHour extends Totals {
  localDate: string;
  startsMs: readonly number[];
}

export interface StoredHour extends Totals {
  hour: number;
  status: WatermarkStatus;
  // The row is the total of the whole Ad Account day, kept on Reporting Hour 0.
  dayLevel: boolean;
  syncedAtMs: number | null;
}

export interface Comparison {
  platform: Totals;
  stored: Totals;
  mismatched: Metric[];
}

// Rounding of many rows on one side and of one total on the other, or a platform correcting a closed hour by a hair.
const RELATIVE_TOLERANCE = 0.005;
const ABSOLUTE_TOLERANCE: Totals = { spend: 0.05, impressions: 2, clicks: 2 };

const nothing = (): Totals => ({ spend: 0, impressions: 0, clicks: 0 });

function addTo(sum: Totals, row: Totals): void {
  for (const metric of METRICS) sum[metric] += row[metric];
}

function exceeds(metric: Metric, larger: number, smaller: number): boolean {
  return larger - smaller > Math.max(ABSOLUTE_TOLERANCE[metric], Math.abs(larger) * RELATIVE_TOLERANCE);
}

// The hours of a day read by hour that were over when they were last pulled. The running hour is left out: its number
// grows between the pull and the check, so it differs without being wrong.
export function comparableHours(date: string, zone: ZoneClock, stored: readonly StoredHour[]): Set<number> {
  const hours = stored.filter(
    ({ hour, status, dayLevel, syncedAtMs }) =>
      status === "ok" &&
      !dayLevel &&
      syncedAtMs !== null &&
      completedReportingHours(date, zone, syncedAtMs).includes(hour),
  );
  return new Set(hours.map(({ hour }) => hour));
}

function dayLevelRow(stored: readonly StoredHour[]): StoredHour | undefined {
  return stored.find((row) => row.dayLevel && row.status === "ok" && row.syncedAtMs !== null);
}

export function isComparable(date: string, zone: ZoneClock, stored: readonly StoredHour[]): boolean {
  return dayLevelRow(stored) !== undefined || comparableHours(date, zone, stored).size > 0;
}

// A day total has no closed hours of its own, but it cannot be below what the hours closed before the pull add up to,
// nor above what the platform reports now.
function compareDayLevel(date: string, row: StoredHour, platform: readonly PlatformHour[]): Comparison {
  const total = nothing();
  const closed = nothing();
  for (const hour of platform) {
    if (hour.localDate !== date) continue;
    addTo(total, hour);
    const last = hour.startsMs.at(-1);
    if (last !== undefined && last + HOUR_MS <= (row.syncedAtMs ?? 0)) addTo(closed, hour);
  }
  const stored = { spend: row.spend, impressions: row.impressions, clicks: row.clicks };
  const mismatched = METRICS.filter(
    (metric) => exceeds(metric, closed[metric], stored[metric]) || exceeds(metric, stored[metric], total[metric]),
  );
  return { platform: total, stored, mismatched };
}

// Compares what is stored for a Reporting Date with what the platform reports for the same hours. Null when no hour can
// be judged yet: hours that never landed or are held belong to the Gap scan and to the review of held hours.
export function compareDay(
  date: string,
  zone: ZoneClock,
  stored: readonly StoredHour[],
  platform: readonly PlatformHour[],
): Comparison | null {
  const day = dayLevelRow(stored);
  if (day !== undefined) {
    return compareDayLevel(date, day, platform);
  }
  const hours = comparableHours(date, zone, stored);
  const start = reportingDayStart(date);
  const theirs = new Map<number, Totals>();
  for (const row of platform) {
    const slots = row.startsMs.map((instant) => Math.floor((instant - start) / HOUR_MS));
    const [slot] = slots;
    if (slot === undefined) continue;
    if (slots.length > 1) {
      // The platform gives one number for two real hours, so neither can be judged alone.
      for (const repeated of slots) hours.delete(repeated);
      continue;
    }
    const sum = theirs.get(slot) ?? nothing();
    addTo(sum, row);
    theirs.set(slot, sum);
  }
  if (hours.size === 0) {
    return null;
  }
  const platformSum = nothing();
  const storedSum = nothing();
  for (const row of stored) {
    if (!hours.has(row.hour)) continue;
    addTo(storedSum, row);
    addTo(platformSum, theirs.get(row.hour) ?? nothing());
  }
  const mismatched = METRICS.filter(
    (metric) =>
      exceeds(metric, platformSum[metric], storedSum[metric]) ||
      exceeds(metric, storedSum[metric], platformSum[metric]),
  );
  return { platform: platformSum, stored: storedSum, mismatched };
}
