import { TiktokPlatformError } from "@adintel/platform-clients";

import { REPORT_PAGE_SIZE } from "./delivery";
import { listPages } from "./paging";
import {
  COUNTRY_DIMENSION,
  DELIVERY_REPORT_PATH,
  countryQuery,
  dimensionOf,
  metricOf,
  reportRowSlots,
  type ReportRow,
} from "./report";

import type { TiktokRead } from "./ports";

const COUNTED_METRICS = ["spend", "impressions", "clicks", "video_play_actions", "video_watched_2s"] as const;

export interface CountryRequest {
  advertiserId: string;
  timezone: string;
  reportingDate: string;
}

export interface CountryPayload {
  payload: string;
  rowCount: number;
}

function delivered(row: ReportRow): boolean {
  return COUNTED_METRICS.some((metric) => Number(metricOf(row, metric)) !== 0);
}

// One day of one Ad Account by country, at the campaign level. That level holds the whole Spend (the ad level misses
// what Smart+ campaigns leave unallocated) and takes a few pages where ad times country takes dozens. TikTok also lists
// the countries a campaign delivered nothing in; those rows say nothing and are left out. Checked on 2026-12-25 with
// live accounts: the countries of a campaign add up to its day total.
export async function collectCountryDelivery(read: TiktokRead, request: CountryRequest): Promise<CountryPayload> {
  const { advertiserId, reportingDate, timezone } = request;
  // Rows move between pages while the platform updates the day: the latest row of a campaign and country wins.
  const seen = new Map<string, ReportRow>();
  for await (const rows of listPages(
    read,
    DELIVERY_REPORT_PATH,
    countryQuery(advertiserId, reportingDate),
    REPORT_PAGE_SIZE,
  )) {
    for (const row of rows) {
      const campaignId = dimensionOf(row, "campaign_id");
      if (campaignId === "") {
        throw new TiktokPlatformError("TIKTOK_UNAVAILABLE", { note: "dòng báo cáo theo quốc gia thiếu campaign_id" });
      }
      if (reportRowSlots(row, timezone, "daily").some((slot) => slot.date === reportingDate)) {
        seen.set(`${campaignId}|${dimensionOf(row, COUNTRY_DIMENSION)}`, row);
      }
    }
  }
  const list = [...seen]
    .filter(([, row]) => delivered(row))
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, row]) => row);
  // The same envelope as a delivery payload, in a fixed order, so an unchanged day keeps its SHA-256 (FR-ING-04).
  const payload = JSON.stringify({
    code: 0,
    message: "OK",
    data: { list, page_info: { page: 1, total_page: 1 } },
    pull: { reporting_date: reportingDate, hours: [] },
  });
  return { payload, rowCount: list.length };
}
