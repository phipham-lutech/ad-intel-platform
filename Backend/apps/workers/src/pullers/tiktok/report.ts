import { TiktokPlatformError } from "@adintel/platform-clients";

import { localHourSlots, parseStatTime, type ReportingSlot } from "./time";

import type { Granularity } from "./tiers";

// UNVERIFIED(SPK-003): report/integrated/get request shape and row layout, stat_time_hour in the advertiser timezone
export const DELIVERY_REPORT_PATH = "report/integrated/get/";

// Atomic counts and Spend only (spec 7.1): ratios such as ctr or cpc are derived in data-core, never read from TikTok.
// UNVERIFIED(SPK-003): names of the video play metrics
// Install metrics are deliberately not requested: TikTok's click-through vs view-through install names are unconfirmed
// and one unknown metric fails the whole report. click_through_installs / view_through_installs (spec 7.1) stay empty
// until SPK-003 confirms them; the days pulled before that must be pulled again (tracked as a deferred issue).
export const DELIVERY_METRICS = [
  "campaign_id",
  "spend",
  "impressions",
  "clicks",
  "video_play_actions",
  "video_watched_2s",
  "currency",
] as const;

const TIME_DIMENSION = { hourly: "stat_time_hour", daily: "stat_time_day" } as const;

// The ad level is what the facts are made of; the campaign level holds the totals it is checked against.
const LEVELS = {
  ad: { dataLevel: "AUCTION_AD", idDimension: "ad_id", metrics: DELIVERY_METRICS },
  // The campaign id is the dimension of these rows and TikTok does not take it as a metric too.
  campaign: {
    dataLevel: "AUCTION_CAMPAIGN",
    idDimension: "campaign_id",
    metrics: DELIVERY_METRICS.filter((metric) => metric !== "campaign_id"),
  },
} as const;

export type ReportLevel = keyof typeof LEVELS;
export type ReportRow = Record<string, unknown>;

export interface DeliveryQueryInput {
  level: ReportLevel;
  advertiserId: string;
  localDate: string;
  granularity: Granularity;
}

export function deliveryQuery(input: DeliveryQueryInput): Record<string, string> {
  const { dataLevel, idDimension, metrics } = LEVELS[input.level];
  return {
    advertiser_id: input.advertiserId,
    service_type: "AUCTION",
    report_type: "BASIC",
    data_level: dataLevel,
    dimensions: JSON.stringify([idDimension, TIME_DIMENSION[input.granularity]]),
    metrics: JSON.stringify(metrics),
    start_date: input.localDate,
    end_date: input.localDate,
  };
}

// Seen as an alpha-2 code in live answers, "None" where TikTok does not know the country
export const COUNTRY_DIMENSION = "country_code";

export function countryQuery(advertiserId: string, localDate: string): Record<string, string> {
  return {
    ...deliveryQuery({ level: "campaign", advertiserId, localDate, granularity: "daily" }),
    dimensions: JSON.stringify([LEVELS.campaign.idDimension, TIME_DIMENSION.daily, COUNTRY_DIMENSION]),
  };
}

function fieldOf(row: ReportRow, group: "dimensions" | "metrics", name: string): string {
  const fields = row[group];
  const value = typeof fields === "object" && fields !== null ? (fields as ReportRow)[name] : undefined;
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

export function dimensionOf(row: ReportRow, name: string): string {
  return fieldOf(row, "dimensions", name);
}

export function metricOf(row: ReportRow, name: string): string {
  return fieldOf(row, "metrics", name);
}

export function idOf(row: ReportRow, level: ReportLevel): string {
  return dimensionOf(row, LEVELS[level].idDimension);
}

// The time bucket as TikTok labels it, in the Ad Account timezone.
export function statLabelOf(row: ReportRow): string {
  return dimensionOf(row, TIME_DIMENSION.hourly) || dimensionOf(row, TIME_DIMENSION.daily);
}

function malformed(note: string): TiktokPlatformError {
  return new TiktokPlatformError("TIKTOK_UNAVAILABLE", { note });
}

function dimensionsOf(row: Record<string, unknown>): Record<string, unknown> {
  const { dimensions } = row;
  if (typeof dimensions !== "object" || dimensions === null || Array.isArray(dimensions)) {
    throw malformed("dòng báo cáo không có dimensions");
  }
  return dimensions as Record<string, unknown>;
}

function statTimeOf(row: Record<string, unknown>, granularity: Granularity): string {
  const value = dimensionsOf(row)[TIME_DIMENSION[granularity]];
  if (typeof value !== "string") {
    throw malformed(`dòng báo cáo thiếu ${TIME_DIMENSION[granularity]}`);
  }
  return value;
}

// The Reporting Slots a report row falls in. Hourly rows are labelled in the Ad Account timezone and move to UTC+7;
// a daily row keeps the Ad Account calendar date on hour 0 (spec 7.5b).
export function reportRowSlots(
  row: Record<string, unknown>,
  timezone: string,
  granularity: Granularity,
): ReportingSlot[] {
  const stamp = parseStatTime(statTimeOf(row, granularity));
  if (!stamp) {
    throw malformed("stat time của dòng báo cáo không đọc được");
  }
  return granularity === "daily" ? [{ date: stamp.date, hour: 0 }] : localHourSlots(timezone, stamp.date, stamp.hour);
}
