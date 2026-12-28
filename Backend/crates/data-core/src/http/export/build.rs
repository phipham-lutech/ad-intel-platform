use chrono::{DateTime, SecondsFormat, Utc};
use rust_decimal::{Decimal, RoundingStrategy};
use serde::Serialize;

use super::params::ExportParams;
use super::store::CampaignCostRow;

pub const TIMEZONE: &str = "Asia/Ho_Chi_Minh";
pub(super) const MONEY_SCALE: u32 = 4;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct CampaignCost {
    pub campaign_id: String,
    pub name: String,
    pub currency: String,
    pub cost: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct PlatformCost {
    pub platform: String,
    pub campaigns: Vec<CampaignCost>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct CostExport {
    pub store_id: String,
    pub from: String,
    pub to: String,
    pub timezone: &'static str,
    pub platform_filter: Vec<String>,
    pub by_platform: Vec<PlatformCost>,
    pub data_as_of: Option<String>,
}

pub fn money(value: Decimal) -> String {
    let mut rounded = value.round_dp_with_strategy(MONEY_SCALE, RoundingStrategy::MidpointAwayFromZero);
    rounded.rescale(MONEY_SCALE);
    rounded.to_string()
}

// Every requested platform appears, even with no campaigns, so a consumer can tell "no spend" from "not asked".
pub fn build(params: &ExportParams, rows: Vec<CampaignCostRow>) -> CostExport {
    let data_as_of: Option<DateTime<Utc>> = rows.iter().map(|row| row.observed_at).max();
    let by_platform = params
        .platforms
        .iter()
        .map(|platform| PlatformCost {
            platform: platform.clone(),
            campaigns: rows
                .iter()
                .filter(|row| &row.platform == platform)
                .map(|row| CampaignCost {
                    campaign_id: row.campaign_id.clone(),
                    name: row.name.clone(),
                    currency: row.currency.clone(),
                    cost: money(row.cost),
                })
                .collect(),
        })
        .collect();
    CostExport {
        store_id: params.store_id.clone(),
        from: params.from.to_string(),
        to: params.to.to_string(),
        timezone: TIMEZONE,
        platform_filter: params.platforms.clone(),
        by_platform,
        data_as_of: data_as_of.map(|at| at.to_rfc3339_opts(SecondsFormat::Secs, true)),
    }
}
