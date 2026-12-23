export const ADJUST_REPORT_URL = "https://automate.adjust.com/reports-service/report";

// Lists the apps the token can see and needs no app token, so it proves an API token on its own.
export const ADJUST_FILTERS_URL = "https://automate.adjust.com/reports-service/filters_data";

export const ADJUST_REQUEST_TIMEOUT_MS = 60_000;

// Ngày của báo cáo tính theo giờ Việt Nam (FR-ING-03).
export const ADJUST_UTC_OFFSET = "+07:00";

// Tên dimension/metric của Report Service gom về MỘT chỗ. Tên theo tài liệu Adjust, chưa đối chiếu với tài khoản thật
// (SPK-002); khi đối chiếu xong chỉ sửa ở đây và ở `ADJUST_METRIC_KEYS`.
export const ADJUST_DIMENSIONS = {
  day: "day",
  appToken: "app_token",
  os: "os_name",
  campaign: "campaign_id_network",
  creative: "creative_id_network",
  // ISO 3166-1 alpha-2; `country` would be the name. UNVERIFIED(SPK-002): dimension name and code case
  country: "country_code",
} as const;

export const ADJUST_METRICS = {
  installs: "installs",
  clicks: "clicks",
  impressions: "impressions",
  activeAdRevenue: "ad_revenue",
  skanInstalls: "skad_installs",
  skanTotalInstalls: "skad_total_installs",
} as const;

// Report Service can return a flat share of the revenue (GROSS_100/85/70/60) and does not document its default. Always
// 100%: store fees and tax are taken off in data-core per App and OS, never twice and never by a hidden flat rate.
// See docs/research/2026-12-15-net-revenue-by-monetization.md.
export const ADJUST_IAP_REVENUE_MODE = "GROSS_100";

// Without it a call over apps set up in different currencies answers a `multiple_currencies` warning (the spike saw USD
// and VND), and the money of each app would follow how that app is set up in Adjust instead of one fixed currency.
export const ADJUST_CURRENCY = "USD";

export const ADJUST_DEFAULT_COHORT_DAYS: readonly number[] = [0, 1, 3, 7];

export interface CohortMetricNames {
  readonly adRev: string;
  readonly iapRev: string;
  readonly subRev: string;
}

export function cohortMetricNames(day: number): CohortMetricNames {
  const suffix = `_d${String(day)}`;
  return {
    adRev: `ad_revenue_total${suffix}`,
    iapRev: `revenue_total${suffix}`,
    subRev: `subscription_revenue_total${suffix}`,
  };
}

export function cohortKey(day: number): string {
  return `d${String(day)}`;
}
