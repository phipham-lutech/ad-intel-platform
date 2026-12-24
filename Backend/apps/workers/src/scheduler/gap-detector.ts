import { GAP_WINDOW_DAYS } from "./config";
import { dateRange, elapsedHours, hourStartMs, shiftDate } from "./reporting-time";

import type { DeliveryWatermark, GapHour, TrackedAccount } from "./types";

export interface GapScan {
  accounts: readonly TrackedAccount[];
  watermarks: readonly DeliveryWatermark[];
  today: string;
  // First day scanned; absent means the whole T-0..T-14 window.
  from?: string;
  nowMs: number;
  graceMs: number;
}

export interface GapDay {
  account: TrackedAccount;
  reportingDate: string;
  hours: number[];
}

export function gapWindow(today: string): { from: string; to: string } {
  return { from: shiftDate(today, -GAP_WINDOW_DAYS), to: today };
}

const keyOf = (accountId: string, date: string, hour: number): string => `${accountId}|${date}|${String(hour)}`;

// A Gap is a Reporting Hour that should have data (it ended, and the grace for the platform to settle it has passed)
// but has no ok Watermark: no row, a row still pending, or one the detector already marked gap_retrying. An Anomaly
// Hold is held on purpose and is not a Gap. A day backfilled by day totals is one row on reporting_hour 0, so only that
// hour is expected on it.
export function detectGaps(scan: GapScan): GapHour[] {
  const rows = new Map<string, DeliveryWatermark>();
  const dayLevel = new Set<string>();
  for (const row of scan.watermarks) {
    rows.set(keyOf(row.adAccountId, row.reportingDate, row.reportingHour), row);
    if (row.hourlyUnavailable) {
      dayLevel.add(`${row.adAccountId}|${row.reportingDate}`);
    }
  }
  const gaps: GapHour[] = [];
  for (const account of scan.accounts) {
    for (const date of dateRange(scan.from ?? gapWindow(scan.today).from, scan.today)) {
      const expected = dayLevel.has(`${account.id}|${date}`) ? [0] : elapsedHours(date, scan.nowMs, scan.graceMs);
      for (const hour of expected) {
        const status = rows.get(keyOf(account.id, date, hour))?.status;
        if (status === undefined || status === "pending" || status === "gap_retrying") {
          gaps.push({ account, reportingDate: date, reportingHour: hour });
        }
      }
    }
  }
  return gaps;
}

// Days that look complete but are not: an hour is written ok while it is still running, so when every later pull fails
// it stays ok with only part of its data, and detectGaps never sees it. Such a day has an ok hour that ended before
// now minus the grace and was last read before it ended. The one row of a day-level day must have been read after the
// newest ended hour.
export function detectStaleDays(
  scan: GapScan & { from: string },
): { account: TrackedAccount; reportingDate: string }[] {
  const accounts = new Map(scan.accounts.map((account) => [account.id, account]));
  const stale = new Map<string, { account: TrackedAccount; reportingDate: string }>();
  for (const row of scan.watermarks) {
    const account = accounts.get(row.adAccountId);
    const syncedAtMs = row.syncedAtMs ?? null;
    if (account === undefined || row.status !== "ok" || syncedAtMs === null) continue;
    if (row.reportingDate < scan.from || row.reportingDate > scan.today) continue;
    const ended = elapsedHours(row.reportingDate, scan.nowMs, scan.graceMs);
    const hour = row.hourlyUnavailable ? ended.at(-1) : ended.find((candidate) => candidate === row.reportingHour);
    if (hour !== undefined && syncedAtMs < hourStartMs(row.reportingDate, hour + 1)) {
      stale.set(`${account.id}|${row.reportingDate}`, { account, reportingDate: row.reportingDate });
    }
  }
  return [...stale.values()];
}

export function groupGapsByDate(gaps: readonly GapHour[]): GapDay[] {
  const days = new Map<string, GapDay>();
  for (const gap of gaps) {
    const key = `${gap.account.id}|${gap.reportingDate}`;
    const day = days.get(key) ?? { account: gap.account, reportingDate: gap.reportingDate, hours: [] };
    day.hours.push(gap.reportingHour);
    days.set(key, day);
  }
  return [...days.values()].map((day) => ({ ...day, hours: day.hours.sort((a, b) => a - b) }));
}
