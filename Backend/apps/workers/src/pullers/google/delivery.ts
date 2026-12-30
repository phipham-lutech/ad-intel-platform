import { z } from "zod";

import { DeliveryRowError } from "./errors";
import { dailyDeliveryQuery, hourlyDeliveryQuery } from "./gaql";
import { inFixedOrder } from "./ordering";
import {
  completedReportingHours,
  daysBetween,
  isLocalDayComplete,
  localDateWindow,
  reportingDateOf,
  reportingHoursOf,
} from "./reporting-window";
import { lookbackTierOfAge } from "../../runtime/lookback";

import type { ZoneClock } from "./reporting-window";
import type { LookbackTier } from "./types";

// Google Ads refuses segments.hour on ad_group_ad (PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE), so no day has a per
// hour read at the ad level: every day is pulled as one day. Raise it to bring the hourly read back where it works.
export const DEFAULT_HOURLY_RETENTION_DAYS = -1;

export function lookbackTierOf(reportingDate: string, nowMs: number): LookbackTier | null {
  const age = daysBetween(reportingDate, reportingDateOf(nowMs));
  return age < 0 ? null : lookbackTierOfAge(age);
}

export interface DeliveryPlan {
  tier: LookbackTier;
  granularity: "hourly" | "daily";
  hours: number[];
  hourlyUnavailable: boolean;
  query: string;
}

export interface DeliveryPlanInput {
  reportingDate: string;
  zone: ZoneClock;
  nowMs: number;
  requestedHours: readonly number[] | null;
  hourlyRetentionDays: number;
}

// A day older than the hourly limit of the platform is pulled as one day and lands on Reporting Hour 0 (spec 7.5b).
// A day still running (Hot) is pulled as it stands, so the cost of today is there before the day ends.
export function planDelivery(input: DeliveryPlanInput): DeliveryPlan | null {
  const tier = lookbackTierOf(input.reportingDate, input.nowMs);
  if (tier === null) {
    return null;
  }
  const age = daysBetween(input.reportingDate, reportingDateOf(input.nowMs));
  if (age > input.hourlyRetentionDays) {
    if (tier === "backfill" && !isLocalDayComplete(input.reportingDate, input.zone, input.nowMs)) {
      return null;
    }
    return {
      tier,
      granularity: "daily",
      hours: [0],
      hourlyUnavailable: true,
      query: dailyDeliveryQuery(input.reportingDate),
    };
  }
  const ended = completedReportingHours(input.reportingDate, input.zone, input.nowMs);
  const hours = input.requestedHours === null ? ended : ended.filter((hour) => input.requestedHours?.includes(hour));
  if (hours.length === 0) {
    return null;
  }
  return {
    tier,
    granularity: "hourly",
    hours,
    hourlyUnavailable: false,
    query: hourlyDeliveryQuery(localDateWindow(input.reportingDate, input.zone)),
  };
}

const deliveryRowSchema = z.looseObject({
  campaign: z.looseObject({ id: z.coerce.string() }),
  adGroupAd: z.looseObject({ ad: z.looseObject({ id: z.coerce.string() }) }),
  segments: z.looseObject({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hour: z.coerce.number().int().min(0).max(23).optional(),
  }),
});

const datedRowSchema = z.looseObject({ segments: z.looseObject({ date: z.string() }) });

// The rows of a query over several days, by day. A day Google returned nothing for has an empty list.
export function rowsByDate(rows: readonly unknown[], dates: readonly string[]): Map<string, unknown[]> {
  const byDate = new Map<string, unknown[]>(dates.map((date) => [date, []]));
  rows.forEach((row, index) => {
    const parsed = datedRowSchema.safeParse(row);
    if (!parsed.success) {
      throw new DeliveryRowError(index);
    }
    byDate.get(parsed.data.segments.date)?.push(row);
  });
  return byDate;
}

export interface PlacedRow {
  row: unknown;
  sortKey: string;
  hour: number;
}

// Keeps the rows that belong to the Reporting Date and the hours being pulled, in one fixed order: Google does not
// promise an order across pages, and the same data must hash to the same SHA-256 so an unchanged pull is skipped.
export function selectDeliveryRows(
  rows: readonly unknown[],
  plan: DeliveryPlan,
  reportingDate: string,
  zone: ZoneClock,
): PlacedRow[] {
  const kept: PlacedRow[] = [];
  rows.forEach((row, index) => {
    const parsed = deliveryRowSchema.safeParse(row);
    if (!parsed.success) {
      throw new DeliveryRowError(index);
    }
    const { segments, campaign, adGroupAd } = parsed.data;
    let hour = 0;
    if (plan.granularity === "daily") {
      if (segments.date !== reportingDate) {
        return;
      }
    } else {
      if (segments.hour === undefined) {
        throw new DeliveryRowError(index);
      }
      const placed = reportingHoursOf(zone, reportingDate, segments.date, segments.hour).filter((reporting) =>
        plan.hours.includes(reporting),
      );
      const first = placed[0];
      if (first === undefined) {
        return;
      }
      hour = first;
    }
    const sortKey = [segments.date, String(segments.hour ?? 0).padStart(2, "0"), campaign.id, adGroupAd.ad.id].join(
      "|",
    );
    kept.push({ row, sortKey, hour });
  });
  return inFixedOrder(kept);
}

export interface DeliveryPayload {
  part?: string;
  hours: number[];
  payload: string;
}

export interface DeliveryPayloadInput {
  rows: readonly PlacedRow[];
  plan: DeliveryPlan;
  reportingDate: string;
  zone: ZoneClock;
  maxPayloadBytes: number;
}

// Hours per part when a day is too large for one payload. A fixed block keeps the part name of a given hour stable
// between pulls, so an unchanged block is skipped by its SHA-256 and only the blocks that moved are published again.
export const HOURS_PER_PART = 4;

function payloadOf(input: DeliveryPayloadInput, rows: readonly PlacedRow[], hours: readonly number[]): string {
  return JSON.stringify({
    results: rows.map((placed) => placed.row),
    pull: {
      reporting_date: input.reportingDate,
      granularity: input.plan.granularity,
      hours,
      time_zone: input.zone.timeZone,
    },
  });
}

// The Raw Payload keeps the `results` of googleAds:search as Google sent them. `pull` records which Reporting Hours the
// payload covers: an hour without any row is still a finished hour, and a pull that only widens the covered hours must
// not hash like the previous one or its watermark would never reach data-core. A payload over the byte limit (the
// consumer refuses a payload that is too large once decompressed) is split by blocks of Reporting Hours.
export function deliveryPayloads(input: DeliveryPayloadInput): DeliveryPayload[] {
  const whole = payloadOf(input, input.rows, input.plan.hours);
  if (Buffer.byteLength(whole) <= input.maxPayloadBytes || input.plan.granularity === "daily") {
    return [{ hours: input.plan.hours, payload: whole }];
  }
  const blocks = [...new Set(input.plan.hours.map((hour) => Math.floor(hour / HOURS_PER_PART)))].sort((a, b) => a - b);
  return blocks.map((block) => {
    const hours = input.plan.hours.filter((hour) => Math.floor(hour / HOURS_PER_PART) === block);
    const rows = input.rows.filter((placed) => Math.floor(placed.hour / HOURS_PER_PART) === block);
    return {
      part: `h${String(block * HOURS_PER_PART).padStart(2, "0")}`,
      hours,
      payload: payloadOf(input, rows, hours),
    };
  });
}
