#![allow(dead_code)]

use std::str::FromStr;

use chrono::NaiveDate;
use data_core::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use data_core::ingest::rows::{SourceDeliveryRow, SourceRow, SourceTime};
use rust_decimal::Decimal;
use serde_json::Value;

fn text(value: &Value, name: &str) -> Result<String, NormalizeError> {
    value[name]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| NormalizeError::new(format!("{name} is not a string")))
}

fn count(value: &Value) -> Result<i64, NormalizeError> {
    value
        .as_str()
        .and_then(|raw| raw.parse().ok())
        .ok_or_else(|| NormalizeError::new(format!("{value} is not an integer string")))
}

// UNVERIFIED(SPK-003): Meta field names follow the golden fixture shape, not a recorded real response
pub fn read_meta_rows(
    insights: &Value,
    os_of_campaign: &dyn Fn(&str) -> Option<String>,
) -> Result<Vec<SourceDeliveryRow>, NormalizeError> {
    let data = insights["data"]
        .as_array()
        .ok_or_else(|| NormalizeError::new("payload has no data array"))?;
    data.iter()
        .map(|row| {
            let label = text(row, "hourly_stats_aggregated_by_advertiser_time_zone")?;
            let hour: u8 = label
                .get(..2)
                .and_then(|hh| hh.parse().ok())
                .ok_or_else(|| NormalizeError::new("bad hour label"))?;
            let date = NaiveDate::parse_from_str(&text(row, "date_start")?, "%Y-%m-%d")
                .map_err(|err| NormalizeError::new(err.to_string()))?;
            let installs = row["actions"].as_array().and_then(|actions| {
                actions
                    .iter()
                    .find(|action| action["action_type"] == "mobile_app_install")
            });
            let installs_of = |name: &str| installs.map(|action| count(&action[name])).transpose();
            let first_value = |name: &str| {
                row[name]
                    .as_array()
                    .and_then(|items| items.first())
                    .map(|item| count(&item["value"]))
                    .transpose()
            };
            let campaign = text(row, "campaign_id")?;
            Ok(SourceDeliveryRow {
                time: SourceTime::Hour { date, hour },
                ad_external_id: text(row, "ad_id")?,
                os: os_of_campaign(&campaign),
                campaign_external_id: campaign,
                spend: Decimal::from_str(&text(row, "spend")?).map_err(|err| NormalizeError::new(err.to_string()))?,
                currency: row["account_currency"].as_str().map(str::to_owned),
                impressions: count(&row["impressions"])?,
                link_clicks: count(&row["inline_link_clicks"])?,
                all_clicks: count(&row["clicks"])?,
                click_through_installs: installs_of("7d_click")?,
                view_through_installs: installs_of("1d_view")?,
                hook_views: first_value("video_3_sec_watched_actions")?,
                video_plays: first_value("video_play_actions")?,
            })
        })
        .collect()
}

// Stands in for the Meta normalizer of CORE-002 so the framework can be driven end to end.
pub struct MetaFixtureNormalizer;

impl Normalizer for MetaFixtureNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        let rows = read_meta_rows(input.payload, &|_| Some("android".to_owned()))?;
        Ok(rows.into_iter().map(SourceRow::Delivery).collect())
    }
}
