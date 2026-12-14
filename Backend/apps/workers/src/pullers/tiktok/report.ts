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

export interface DeliveryQueryInput {
  advertiserId: string;
  localDate: string;
  granularity: Granularity;
}

export function deliveryQuery(input: DeliveryQueryInput): Record<string, string> {
  return {
    advertiser_id: input.advertiserId,
    service_type: "AUCTION",
    report_type: "BASIC",
    data_level: "AUCTION_AD",
    dimensions: JSON.stringify(["ad_id", TIME_DIMENSION[input.granularity]]),
    metrics: JSON.stringify(DELIVERY_METRICS),
    start_date: input.localDate,
    end_date: input.localDate,
  };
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
