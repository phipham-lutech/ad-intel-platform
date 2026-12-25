use std::fmt;

use chrono::NaiveDate;
use contracts::ingest_raw_v1::IngestRaw;
use rust_decimal::Decimal;

use super::account::AccountContext;
use super::mmp::{ActiveRevenueFact, CohortFact, SkanFact, SourceActiveRevenueRow, SourceCohortRow, SourceSkanRow};
use super::structure::SourceStructure;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Os {
    Android,
    Ios,
}

impl Os {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "android" => Some(Self::Android),
            "ios" => Some(Self::Ios),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Android => "android",
            Self::Ios => "ios",
        }
    }
}

// The time a source row carries: the Ad Account's own calendar, before conversion to the Reporting Date and Hour.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceTime {
    Hour { date: NaiveDate, hour: u8 },
    Day { date: NaiveDate },
}

// What a per-source normalizer emits for delivery: one row per ad and source hour, still in the Ad Account timezone
// and Original Currency. Every field a normalizer could not read from the payload is rejected by the validator, so
// currency and os stay raw here.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceDeliveryRow {
    pub time: SourceTime,
    pub ad_external_id: String,
    pub campaign_external_id: String,
    pub os: Option<String>,
    pub spend: Decimal,
    pub currency: Option<String>,
    pub impressions: i64,
    pub link_clicks: i64,
    pub all_clicks: i64,
    pub click_through_installs: Option<i64>,
    pub view_through_installs: Option<i64>,
    pub hook_views: Option<i64>,
    pub video_plays: Option<i64>,
}

// The ad that holds what a source gives to a Campaign but to no ad of it: the Spend TikTok leaves unallocated, and the
// by-country delivery of the platforms that only have it per Campaign. The TikTok puller writes the same id
// (apps/workers/src/pullers/tiktok/unallocated.ts).
pub const UNALLOCATED_AD_PREFIX: &str = "unallocated:";

pub fn unallocated_ad_id(campaign_external_id: &str) -> String {
    format!("{UNALLOCATED_AD_PREFIX}{campaign_external_id}")
}

// A delivery row of a by-country payload (kind delivery_country): one Ad Account calendar day per ad and country, never
// an hour. The country is already an ISO 3166 alpha-2 code, ZZ when the source gave none.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceCountryDeliveryRow {
    pub country_code: String,
    pub delivery: SourceDeliveryRow,
}

#[derive(Debug, Clone, PartialEq)]
pub enum SourceRow {
    Delivery(SourceDeliveryRow),
    CountryDelivery(SourceCountryDeliveryRow),
    Cohort(Box<SourceCohortRow>),
    ActiveRevenue(SourceActiveRevenueRow),
    Skan(SourceSkanRow),
    // The Campaign, Ad and Platform Media list of one structure payload (FR-ING-02)
    Structure(SourceStructure),
}

// A delivery row ready for the writer: Reporting Date and Hour in UTC+7, Spend in USD with the FX Rate applied.
#[derive(Debug, Clone, PartialEq)]
pub struct DeliveryFact {
    pub platform_code: String,
    pub ad_external_id: String,
    pub campaign_external_id: String,
    pub reporting_date: NaiveDate,
    pub reporting_hour: u8,
    pub hourly_unavailable: bool,
    pub os: Option<Os>,
    pub spend_original: Decimal,
    pub original_currency: String,
    pub fx_rate_applied: Decimal,
    pub fx_provisional: bool,
    pub spend_usd: Decimal,
    pub impressions: i64,
    pub link_clicks: i64,
    pub all_clicks: i64,
    pub click_through_installs: Option<i64>,
    pub view_through_installs: Option<i64>,
    pub hook_views: Option<i64>,
    pub video_plays: Option<i64>,
}

// A by-country delivery row ready for the writer. The day is the Ad Account's calendar day; `account_calendar_day` says
// it differs from the UTC+7 Reporting Date because the Ad Account was not on UTC+7 that day. The delivery keeps
// reporting_hour 0 and hourly_unavailable false: neither applies to a day row of its own grain.
#[derive(Debug, Clone, PartialEq)]
pub struct CountryDeliveryFact {
    pub country_code: String,
    pub account_calendar_day: bool,
    pub delivery: DeliveryFact,
}

// The structure of one Ad Account as a payload listed it, validated and ready for the writer to upsert into campaigns,
// ads and platform_media under the Ad Account of the batch. App and OS of a Campaign are resolved by the writer.
#[derive(Debug, Clone, PartialEq)]
pub struct StructureFact {
    pub platform_code: String,
    pub structure: SourceStructure,
}

#[derive(Debug, Clone, PartialEq)]
pub enum FactRow {
    Delivery(DeliveryFact),
    CountryDelivery(CountryDeliveryFact),
    Cohort(Box<CohortFact>),
    ActiveRevenue(ActiveRevenueFact),
    Skan(SkanFact),
    Structure(StructureFact),
}

impl FactRow {
    pub fn as_delivery(&self) -> Option<&DeliveryFact> {
        match self {
            Self::Delivery(fact) => Some(fact),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Warning {
    // The Ad Account timezone is not a whole number of hours away from UTC+7, so a source hour straddles two
    // Reporting Hours. The row is placed on the Reporting Hour its start falls in.
    PartialHourOffset {
        timezone: String,
        minutes_past_hour: u8,
    },
    // The timezone repeats a local hour (end of DST) but the source gave a single row for it, so the repeated hour
    // may have been merged by the platform. The row is placed on the first occurrence.
    RepeatedHourSingleRow {
        timezone: String,
        local_date: NaiveDate,
        local_hour: u8,
    },
    // An Adjust payload listed rows of a platform the App is not on (android-tv, windows, ...). They are not stored.
    OtherPlatformRowsSkipped {
        os: String,
        rows: usize,
    },
}

impl fmt::Display for Warning {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PartialHourOffset {
                timezone,
                minutes_past_hour,
            } => write!(
                f,
                "timezone {timezone} is {minutes_past_hour} minutes off the UTC+7 hour grid, \
                 rows keep the hour they start in"
            ),
            Self::RepeatedHourSingleRow {
                timezone,
                local_date,
                local_hour,
            } => write!(
                f,
                "local hour {local_hour} of {local_date} occurs twice in {timezone} but the source has one row for it"
            ),
            Self::OtherPlatformRowsSkipped { os, rows } => {
                write!(
                    f,
                    "{rows} Adjust row(s) of os {os:?} skipped: only android and ios are stored"
                )
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct NormalizedBatch {
    pub message: IngestRaw,
    pub account: AccountContext,
    pub rows: Vec<FactRow>,
    pub warnings: Vec<Warning>,
    pub fx_provisional: bool,
}
