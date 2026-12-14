import { GAP_WINDOW_DAYS } from "./config";
import { dateRange, elapsedHours, shiftDate } from "./reporting-time";

import type { DeliveryWatermark, GapHour, TrackedAccount } from "./types";

export interface GapScan {
  accounts: readonly TrackedAccount[];
  watermarks: readonly DeliveryWatermark[];
  today: string;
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
  const { from, to } = gapWindow(scan.today);
  const gaps: GapHour[] = [];
  for (const account of scan.accounts) {
    for (const date of dateRange(from, to)) {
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
