use std::collections::{BTreeMap, HashMap};

use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde_json::Value;

use crate::ingest::mmp::SourceSkanRow;
use crate::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use crate::ingest::rows::SourceRow;

use super::cells::{count, date, decimal, ensure_object, os, required_text, rows_of, text};
use super::fields;

type GroupKey = (NaiveDate, String, String);

// SKAN postbacks (kind skan): one fact per postback day, app token and Campaign, summing the rows Adjust splits by
// conversion value. The postback day is the day the postback arrived, so a postback 48 hours after the install belongs
// to a later day than the Cohort. Rows only ever become SKAN facts; they never reach the Cohort normalizer.
#[derive(Default)]
pub struct AdjustSkanNormalizer;

impl AdjustSkanNormalizer {
    pub fn new() -> Self {
        Self
    }
}

impl Normalizer for AdjustSkanNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        let mut order: Vec<GroupKey> = Vec::new();
        let mut groups: HashMap<GroupKey, SourceSkanRow> = HashMap::new();
        for (index, row) in rows_of(input.payload)?.iter().enumerate() {
            ensure_object(index, row)?;
            let postback_date = date(index, row, fields::DAY)?;
            let token = text(index, row, fields::APP_TOKEN)?.unwrap_or_else(|| input.account.external_id.clone());
            let campaign = required_text(index, row, fields::CAMPAIGN)?;
            let key = (postback_date, token, campaign);
            let Some(line) = read_line(index, row)? else {
                continue;
            };
            let group = groups.entry(key.clone()).or_insert_with(|| {
                order.push(key.clone());
                SourceSkanRow {
                    postback_date: key.0,
                    adjust_app_token: key.1.clone(),
                    os: None,
                    campaign_external_id: key.2.clone(),
                    installs: 0,
                    conversion_values: BTreeMap::new(),
                    revenue_estimated: None,
                    // UNVERIFIED(SPK-002): SKAN installs and revenue are modelled by Adjust, so every row is flagged estimated
                    estimated: true,
                }
            });
            if group.os.is_none() {
                group.os = os(index, row, fields::OS)?;
            }
            group.installs = group
                .installs
                .checked_add(line.installs)
                .ok_or_else(|| NormalizeError::new(format!("row {index}: SKAN installs overflow")))?;
            if let Some(conversion_value) = line.conversion_value {
                *group.conversion_values.entry(conversion_value).or_insert(0) += line.installs;
            }
            if let Some(revenue) = line.revenue {
                group.revenue_estimated = Some(
                    group
                        .revenue_estimated
                        .unwrap_or(Decimal::ZERO)
                        .checked_add(revenue)
                        .ok_or_else(|| NormalizeError::new(format!("row {index}: SKAN revenue overflow")))?,
                );
            }
        }
        Ok(order
            .into_iter()
            .filter_map(|key| groups.remove(&key))
            .map(SourceRow::Skan)
            .collect())
    }
}

struct Line {
    installs: i64,
    conversion_value: Option<String>,
    revenue: Option<Decimal>,
}

// A line with neither installs nor revenue carries nothing to reconcile and is skipped. SKAN installs cannot be Pending
// in the table (display only, never scored), so a missing install figure next to a revenue figure counts as 0.
fn read_line(index: usize, row: &Value) -> Result<Option<Line>, NormalizeError> {
    let installs = count(index, row, fields::SKAN_INSTALLS)?;
    let revenue = decimal(index, row, fields::SKAN_REVENUE)?;
    if installs.is_none() && revenue.is_none() {
        return Ok(None);
    }
    Ok(Some(Line {
        installs: installs.unwrap_or(0),
        conversion_value: text(index, row, fields::SKAN_CONVERSION_VALUE)?,
        revenue,
    }))
}
