// Every Adjust column the normalizers read lives in this file, so the answer of spike SPK-002 changes one place.
// A column with more than one name lists the golden fixture name first and the name the Adjust client requests second;
// the first name present with a value wins.

// UNVERIFIED(SPK-002): dimension names follow the Report Service documentation, no recorded real response yet
pub const DAY: &[&str] = &["day"];
pub const APP_TOKEN: &[&str] = &["app_token"];
pub const OS: &[&str] = &["os_name"];
pub const CAMPAIGN: &[&str] = &["campaign_id_network"];
pub const CREATIVE: &[&str] = &["creative_id_network"];
pub const COUNTRY: &[&str] = &["country_code"];

// UNVERIFIED(SPK-002): metric names follow the Report Service documentation, no recorded real response yet
pub const INSTALLS: &[&str] = &["installs"];
pub const CLICKS: &[&str] = &["clicks"];
pub const IMPRESSIONS: &[&str] = &["impressions"];
pub const ACTIVE_AD_REVENUE: &[&str] = &["ad_revenue"];

// UNVERIFIED(SPK-002): SKAN column names and whether skad_revenue exists are assumed
pub const SKAN_INSTALLS: &[&str] = &["skad_installs"];
pub const SKAN_REVENUE: &[&str] = &["skad_revenue"];
pub const SKAN_CONVERSION_VALUE: &[&str] = &["conversion_value"];

pub type AgeNames = [&'static [&'static str]; 6];

// UNVERIFIED(SPK-002): cumulative Cohort revenue column names per Cohort Age
pub const AD_REVENUE: AgeNames = [
    &["ad_revenue_d0", "ad_revenue_total_d0"],
    &["ad_revenue_d1", "ad_revenue_total_d1"],
    &["ad_revenue_d3", "ad_revenue_total_d3"],
    &["ad_revenue_d7", "ad_revenue_total_d7"],
    &["ad_revenue_d14", "ad_revenue_total_d14"],
    &["ad_revenue_d30", "ad_revenue_total_d30"],
];

pub const IAP_REVENUE: AgeNames = [
    &["iap_revenue_d0", "revenue_total_d0"],
    &["iap_revenue_d1", "revenue_total_d1"],
    &["iap_revenue_d3", "revenue_total_d3"],
    &["iap_revenue_d7", "revenue_total_d7"],
    &["iap_revenue_d14", "revenue_total_d14"],
    &["iap_revenue_d30", "revenue_total_d30"],
];

pub const SUB_REVENUE: AgeNames = [
    &["sub_revenue_d0", "subscription_revenue_total_d0"],
    &["sub_revenue_d1", "subscription_revenue_total_d1"],
    &["sub_revenue_d3", "subscription_revenue_total_d3"],
    &["sub_revenue_d7", "subscription_revenue_total_d7"],
    &["sub_revenue_d14", "subscription_revenue_total_d14"],
    &["sub_revenue_d30", "subscription_revenue_total_d30"],
];

// UNVERIFIED(SPK-002): whether Adjust returns retained users per Cohort Age at all, and under which name
pub const RETENTION: AgeNames = [
    &["retained_users_d0", "retention_d0"],
    &["retained_users_d1", "retention_d1"],
    &["retained_users_d3", "retention_d3"],
    &["retained_users_d7", "retention_d7"],
    &["retained_users_d14", "retention_d14"],
    &["retained_users_d30", "retention_d30"],
];
