export const ANDROID_TOKEN = "demo_adjust_token_puzzle_android";
export const IOS_TOKEN = "demo_adjust_token_puzzle_ios";

export const ANDROID_APP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const IOS_APP_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

// Values follow the golden case adjust-null-vs-zero; column names follow the Adjust client (CON-003): cohort revenue is
// `<kind>_total_dN`. Cohort A (12-12) has no installs yet, B (12-11) has 150 installs and a D3 value Adjust has not
// delivered, C (12-10) is a confirmed Zero. golden-fixtures.spec.ts reads the golden input files themselves.
export const COHORT_REPORT = {
  rows: [
    {
      day: "2026-12-12",
      app_token: ANDROID_TOKEN,
      os_name: "android",
      campaign_id_network: "9900000032001",
      clicks: "40",
      impressions: "2000",
    },
    {
      day: "2026-12-11",
      app_token: ANDROID_TOKEN,
      os_name: "android",
      campaign_id_network: "9900000032002",
      installs: "150",
      clicks: "310",
      impressions: "9000",
      ad_revenue: "4.25",
      ad_revenue_total_d0: "12.50",
      ad_revenue_total_d1: "20.00",
      ad_revenue_total_d3: null,
      revenue_total_d0: "0",
      revenue_total_d1: "0",
      revenue_total_d3: null,
      subscription_revenue_total_d0: "0",
      subscription_revenue_total_d1: "0",
    },
    {
      day: "2026-12-10",
      app_token: ANDROID_TOKEN,
      os_name: "android",
      campaign_id_network: "9900000032003",
      installs: "0",
      clicks: "25",
      impressions: "1200",
      ad_revenue: "0",
      ad_revenue_total_d0: "0",
      ad_revenue_total_d1: "0",
      ad_revenue_total_d3: "0",
      revenue_total_d0: "0",
      revenue_total_d1: "0",
      revenue_total_d3: "0",
      subscription_revenue_total_d0: "0",
      subscription_revenue_total_d1: "0",
      subscription_revenue_total_d3: "0",
    },
  ],
  // Adjust sums the whole requested range here, so it moves whenever any day of the range moves.
  totals: { installs: "150", clicks: "375", impressions: "12200", ad_revenue: "4.25" },
  warnings: [],
};

export const SKAN_REPORT = {
  rows: [
    {
      day: "2026-12-12",
      app_token: IOS_TOKEN,
      campaign_id_network: "9900000042001",
      skad_installs: "7",
      skad_total_installs: "7",
    },
  ],
  totals: { skad_installs: "7", skad_total_installs: "7" },
  warnings: [],
};
