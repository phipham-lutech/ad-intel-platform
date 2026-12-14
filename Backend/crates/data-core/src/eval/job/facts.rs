use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;

use crate::eval::score::{Level, Os};
use crate::eval::trust::SpendRevision;

// One day of Ad Platform delivery of one subject, as the rollup stores it. A NULL install or hook column means the
// Ad Platform does not report it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DeliveryDay {
    pub date: NaiveDate,
    pub spend_usd: Decimal,
    pub impressions: i64,
    pub link_clicks: i64,
    pub click_through_installs: Option<i64>,
    pub view_through_installs: Option<i64>,
    pub hook_views: Option<i64>,
}

// One install day of Adjust Cohort figures of one subject, at the Cohort Age of the Evaluation. None is Pending (NULL in
// fact_cohort_daily or a missing key of the age map): the MMP has not delivered it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CohortDay {
    pub install_date: NaiveDate,
    pub attributed_installs: Option<i64>,
    pub ad_rev: Option<Decimal>,
    pub iap_rev: Option<Decimal>,
    pub sub_rev: Option<Decimal>,
    pub retained_users: Option<i64>,
}

// Everything one subject's Evaluation reads from the database before any arithmetic.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubjectFacts {
    pub level: Level,
    pub subject_id: String,
    pub platform_code: String,
    // Ad Accounts the subject's Spend is booked on; the Data Trust figures are read per account.
    pub ad_account_ids: Vec<String>,
    pub delivery: Vec<DeliveryDay>,
    pub cohort: Vec<CohortDay>,
    // Scores of earlier Evaluations inside the Good Time Ratio window, one per day run, oldest first.
    pub past_scores: Vec<Option<Decimal>>,
}

// The Watermark and Spend figures of one Ad Account that Data Trust reads (spec 7.4).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct AccountTrustFacts {
    pub ok_hours: u32,
    pub expected_hours: u32,
    pub last_synced_at: Option<DateTime<Utc>>,
    pub spend_7d_usd: Decimal,
    pub revisions: Vec<SpendRevision>,
}

// Which Evaluations one run produces: one App and OS, its active Formula Version and the Cohort Age it is read at.
#[derive(Debug, Clone, PartialEq)]
pub struct ScopeContext {
    pub app_id: String,
    pub os: Os,
    pub subscription: bool,
    pub formula_version_id: String,
    pub weights: serde_json::Value,
    pub thresholds: serde_json::Value,
    pub revenue_streams: RevenueStreams,
}

// The revenue streams the ROAS of an App is made of. An App only has the streams of its monetization: reading a stream
// it never earns would leave a Pending hole in every ROAS.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RevenueStreams {
    pub ad: bool,
    pub iap: bool,
    pub sub: bool,
}

impl RevenueStreams {
    // apps.monetization: iaa, iap, sub or hybrid.
    pub fn of_monetization(monetization: &str) -> Self {
        match monetization {
            "iaa" => Self {
                ad: true,
                iap: false,
                sub: false,
            },
            "iap" => Self {
                ad: false,
                iap: true,
                sub: false,
            },
            "sub" => Self {
                ad: false,
                iap: false,
                sub: true,
            },
            _ => Self {
                ad: true,
                iap: true,
                sub: true,
            },
        }
    }
}
