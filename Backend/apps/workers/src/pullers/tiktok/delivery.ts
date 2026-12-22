import { listPages } from "./paging";
import { DELIVERY_REPORT_PATH, deliveryQuery, reportRowSlots } from "./report";
import { localDatesCovering } from "./time";

import type { TiktokRead } from "./ports";
import type { Granularity } from "./tiers";

export const REPORT_PAGE_SIZE = 1_000;
export const DEFAULT_MAX_ROWS_PER_PAYLOAD = 100_000;

export interface DeliveryRequest {
  advertiserId: string;
  timezone: string;
  reportingDate: string;
  granularity: Granularity;
  // Reporting Hours of the date the pull settles; rows of any other hour are held back for a later pull.
  hours: readonly number[];
  maxRowsPerPayload: number;
}

export interface DeliveryBatch {
  payload: string;
  part?: string;
  hours: number[];
  rowCount: number;
}

type ReportRow = Record<string, unknown>;

function dimensionOf(row: ReportRow, name: string): string {
  const { dimensions } = row;
  const value = typeof dimensions === "object" && dimensions !== null ? (dimensions as ReportRow)[name] : undefined;
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

// Ids are numeric strings that can exceed 2^53, so order by length and then by digits instead of by number.
function compareIds(left: string, right: string): number {
  return left.length - right.length || (left < right ? -1 : left > right ? 1 : 0);
}

function labelOf(row: ReportRow): string {
  return dimensionOf(row, "stat_time_hour") || dimensionOf(row, "stat_time_day");
}

// Ad first, then time (the label sorts as time). Rows that tie keep the order the platform returned them: data-core
// gives the first of two rows with the same local hour to the first Reporting Hour when the clocks go back.
function compareRows(left: ReportRow, right: ReportRow): number {
  const byAd = compareIds(dimensionOf(left, "ad_id"), dimensionOf(right, "ad_id"));
  if (byAd !== 0) {
    return byAd;
  }
  const leftLabel = labelOf(left);
  const rightLabel = labelOf(right);
  return leftLabel < rightLabel ? -1 : leftLabel > rightLabel ? 1 : 0;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

// The payload keeps the shape of a TikTok report response (code, data.list, page_info) so the normalizer reads it as it
// would a single page. Nothing that changes between identical pulls (request id, fetch time) goes in, and rows are put
// in a fixed order, so an unchanged day hashes to the same SHA-256 and is not published twice (FR-ING-04).
function envelope(rows: ReportRow[], reportingDate: string, hours: readonly number[]): string {
  return JSON.stringify({
    code: 0,
    message: "OK",
    data: { list: rows, page_info: { page: 1, total_page: 1 } },
    pull: { reporting_date: reportingDate, hours },
  });
}

export async function collectDelivery(read: TiktokRead, request: DeliveryRequest): Promise<DeliveryBatch[]> {
  const settled = new Set(request.hours);
  if (settled.size === 0) {
    return [];
  }
  const localDates =
    request.granularity === "daily"
      ? [request.reportingDate]
      : localDatesCovering(request.timezone, request.reportingDate);
  const byHour = new Map<number, ReportRow[]>();
  // Reporting Hours that only exist as the second slot of a repeated local hour: they travel with the first one.
  const partners = new Set<number>();

  for (const localDate of localDates) {
    const query = deliveryQuery({
      advertiserId: request.advertiserId,
      localDate,
      granularity: request.granularity,
    });
    // Rows move between pages while the platform updates the day, and data-core refuses a batch that holds an ad and
    // hour twice. An ad and label keeps as many rows as Reporting Hours its local hour stands for (two for the hour
    // repeated when the clocks go back, wherever the pages split them, else one), and the latest rows win.
    const seen = new Map<string, ReportRow[]>();
    for await (const rows of listPages(read, DELIVERY_REPORT_PATH, query, REPORT_PAGE_SIZE)) {
      for (const row of rows) {
        const key = `${dimensionOf(row, "ad_id")}|${labelOf(row)}`;
        const capacity = Math.max(1, reportRowSlots(row, request.timezone, request.granularity).length);
        seen.set(key, [...(seen.get(key) ?? []), row].slice(-capacity));
      }
    }
    for (const row of [...seen.values()].flat()) {
      const [slot, ...others] = reportRowSlots(row, request.timezone, request.granularity).filter(
        (candidate) => candidate.date === request.reportingDate && settled.has(candidate.hour),
      );
      if (slot) {
        byHour.set(slot.hour, [...(byHour.get(slot.hour) ?? []), row]);
        others.forEach((other) => partners.add(other.hour));
      }
    }
  }

  const hours = [...settled].sort((left, right) => left - right);
  const groups: { hours: number[]; rows: ReportRow[] }[] = [];
  let current: { hours: number[]; rows: ReportRow[] } = { hours: [], rows: [] };
  for (const hour of hours) {
    if (partners.has(hour) && current.hours.length > 0) {
      current.hours.push(hour);
      continue;
    }
    const rows = [...(byHour.get(hour) ?? [])].sort(compareRows);
    if (current.rows.length > 0 && current.rows.length + rows.length > request.maxRowsPerPayload) {
      groups.push(current);
      current = { hours: [], rows: [] };
    }
    current.hours.push(hour);
    current.rows.push(...rows);
  }
  groups.push(current);

  return groups.map((group) => {
    const first = group.hours[0];
    const last = group.hours[group.hours.length - 1];
    return {
      payload: envelope(group.rows, request.reportingDate, group.hours),
      ...(groups.length > 1 && first !== undefined && last !== undefined
        ? { part: `h${pad2(first)}-${pad2(last)}` }
        : {}),
      hours: group.hours,
      rowCount: group.rows.length,
    };
  });
}
