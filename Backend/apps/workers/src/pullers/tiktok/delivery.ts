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

function idOf(row: ReportRow): string {
  const { dimensions } = row;
  const adId = typeof dimensions === "object" && dimensions !== null ? (dimensions as ReportRow).ad_id : undefined;
  return typeof adId === "string" || typeof adId === "number" ? String(adId) : "";
}

// Ids are numeric strings that can exceed 2^53, so order by length and then by digits instead of by number.
function compareIds(left: string, right: string): number {
  return left.length - right.length || (left < right ? -1 : left > right ? 1 : 0);
}

function compareRows(left: ReportRow, right: ReportRow): number {
  const byAd = compareIds(idOf(left), idOf(right));
  if (byAd !== 0) {
    return byAd;
  }
  const leftText = JSON.stringify(left);
  const rightText = JSON.stringify(right);
  return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

// The payload keeps the shape of a TikTok report response (code, data.list, page_info) so the normalizer reads it as it
// would a single page. Nothing that changes between identical pulls (request id, fetch time) goes in, and rows are put
// in a fixed order, so an unchanged day hashes to the same SHA-256 and is not published twice (FR-ING-04).
function envelope(rows: ReportRow[]): string {
  return JSON.stringify({ code: 0, message: "OK", data: { list: rows, page_info: { page: 1, total_page: 1 } } });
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
  const byHour = new Map<number, Map<string, ReportRow>>();

  for (const localDate of localDates) {
    const query = deliveryQuery({
      advertiserId: request.advertiserId,
      localDate,
      granularity: request.granularity,
    });
    for await (const page of listPages(read, DELIVERY_REPORT_PATH, query, REPORT_PAGE_SIZE)) {
      for (const row of page) {
        const slot = reportRowSlots(row, request.timezone, request.granularity).find(
          (candidate) => candidate.date === request.reportingDate && settled.has(candidate.hour),
        );
        if (slot) {
          const rows = byHour.get(slot.hour) ?? new Map<string, ReportRow>();
          rows.set(JSON.stringify(row), row);
          byHour.set(slot.hour, rows);
        }
      }
    }
  }

  const hours = [...settled].sort((left, right) => left - right);
  const groups: { hours: number[]; rows: ReportRow[] }[] = [];
  let current: { hours: number[]; rows: ReportRow[] } = { hours: [], rows: [] };
  for (const hour of hours) {
    const rows = [...(byHour.get(hour)?.values() ?? [])].sort(compareRows);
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
      payload: envelope(group.rows),
      ...(groups.length > 1 && first !== undefined && last !== undefined
        ? { part: `h${pad2(first)}-${pad2(last)}` }
        : {}),
      hours: group.hours,
      rowCount: group.rows.length,
    };
  });
}
