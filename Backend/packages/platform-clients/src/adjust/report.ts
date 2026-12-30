import { z } from "zod";

import { ADJUST_DIMENSIONS, ADJUST_METRICS, cohortKey, cohortMetricNames } from "./config";
import { AdjustPlatformError } from "./errors";
import { dimensionValueOf, metricValueOf } from "./metric-value";

export interface AdjustCohortRevenue {
  readonly ad_rev: string | null;
  readonly iap_rev: string | null;
  readonly sub_rev: string | null;
}

export interface AdjustReportRow {
  readonly day: string;
  readonly app_token: string;
  readonly os_name: string;
  readonly campaign_id_network: string;
  readonly creative_id_network: string | null;
  readonly country_code: string | null;
  readonly attributed_installs: string | null;
  readonly mmp_clicks: string | null;
  readonly mmp_impressions: string | null;
  readonly active_ad_rev: string | null;
  readonly cohort: Readonly<Record<string, AdjustCohortRevenue>>;
}

export interface AdjustSkanRow {
  readonly day: string;
  readonly app_token: string;
  readonly campaign_id_network: string;
  readonly skan_installs: string | null;
  readonly skan_total_installs: string | null;
}

export interface AdjustCampaignInstalls {
  readonly app_token: string;
  readonly campaign_id_network: string;
  readonly installs: string | null;
}

export interface AdjustReportParseOptions {
  readonly cohortDays: readonly number[];
}

const bodySchema = z.object({ rows: z.array(z.record(z.string(), z.unknown())) });

function rowsOf(body: unknown): readonly Readonly<Record<string, unknown>>[] {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) throw new AdjustPlatformError("ADJUST_RESPONSE_INVALID", { note: "thiếu mảng rows" });
  return parsed.data.rows;
}

function metric(row: Readonly<Record<string, unknown>>, column: string): string | null {
  return metricValueOf(row[column], column);
}

function dimension(row: Readonly<Record<string, unknown>>, column: string): string {
  return dimensionValueOf(row[column], column, true);
}

function cohortOf(
  row: Readonly<Record<string, unknown>>,
  cohortDays: readonly number[],
): Readonly<Record<string, AdjustCohortRevenue>> {
  const cohort: Record<string, AdjustCohortRevenue> = {};
  for (const day of cohortDays) {
    const names = cohortMetricNames(day);
    cohort[cohortKey(day)] = {
      ad_rev: metric(row, names.adRev),
      iap_rev: metric(row, names.iapRev),
      sub_rev: metric(row, names.subRev),
    };
  }
  return cohort;
}

// Chuẩn hóa phản hồi Report Service thành dòng có tên cột nội bộ. Số luôn là chuỗi thập phân: `null` = Adjust chưa trả
// (Pending), "0" = Adjust trả đúng 0 (Zero).
export function parseAdjustReport(body: unknown, options: AdjustReportParseOptions): AdjustReportRow[] {
  return rowsOf(body).map((row) => ({
    day: dimension(row, ADJUST_DIMENSIONS.day),
    app_token: dimension(row, ADJUST_DIMENSIONS.appToken),
    os_name: dimension(row, ADJUST_DIMENSIONS.os).toLowerCase(),
    campaign_id_network: dimension(row, ADJUST_DIMENSIONS.campaign),
    creative_id_network: dimensionValueOf(row[ADJUST_DIMENSIONS.creative], ADJUST_DIMENSIONS.creative, false),
    country_code: dimensionValueOf(row[ADJUST_DIMENSIONS.country], ADJUST_DIMENSIONS.country, false),
    attributed_installs: metric(row, ADJUST_METRICS.installs),
    mmp_clicks: metric(row, ADJUST_METRICS.clicks),
    mmp_impressions: metric(row, ADJUST_METRICS.impressions),
    active_ad_rev: metric(row, ADJUST_METRICS.activeAdRevenue),
    cohort: cohortOf(row, options.cohortDays),
  }));
}

export function parseAdjustSkan(body: unknown): AdjustSkanRow[] {
  return rowsOf(body).map((row) => ({
    day: dimension(row, ADJUST_DIMENSIONS.day),
    app_token: dimension(row, ADJUST_DIMENSIONS.appToken),
    campaign_id_network: dimension(row, ADJUST_DIMENSIONS.campaign),
    skan_installs: metric(row, ADJUST_METRICS.skanInstalls),
    skan_total_installs: metric(row, ADJUST_METRICS.skanTotalInstalls),
  }));
}

// Installs without a Campaign ID (organic) are left out.
export function parseAdjustCampaignInstalls(body: unknown): AdjustCampaignInstalls[] {
  return rowsOf(body).flatMap((row) => {
    const campaign = dimensionValueOf(row[ADJUST_DIMENSIONS.campaign], ADJUST_DIMENSIONS.campaign, false);
    if (campaign === null) return [];
    return [
      {
        app_token: dimension(row, ADJUST_DIMENSIONS.appToken),
        campaign_id_network: campaign,
        installs: metric(row, ADJUST_METRICS.installs),
      },
    ];
  });
}
