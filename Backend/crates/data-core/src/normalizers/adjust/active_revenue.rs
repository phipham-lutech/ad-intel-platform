use serde_json::Value;

use crate::ingest::mmp::SourceActiveRevenueRow;
use crate::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use crate::ingest::rows::SourceRow;

use super::cells::{date, decimal, ensure_object, os, required_text, rows_of, text};
use super::fields;

// Active Date Ad Revenue (kind active_ad_revenue): Ad Revenue by the day it was earned, not by Cohort. The fact column
// cannot hold Pending, so a row Adjust sent without a figure is left out (no row = not delivered) while a delivered 0
// becomes a row with 0.
#[derive(Default)]
pub struct AdjustActiveRevenueNormalizer;

impl AdjustActiveRevenueNormalizer {
    pub fn new() -> Self {
        Self
    }

    fn read(index: usize, row: &Value, default_token: &str) -> Result<Option<SourceActiveRevenueRow>, NormalizeError> {
        ensure_object(index, row)?;
        let revenue_date = date(index, row, fields::DAY)?;
        let Some(ad_rev) = decimal(index, row, fields::ACTIVE_AD_REVENUE)? else {
            return Ok(None);
        };
        Ok(Some(SourceActiveRevenueRow {
            revenue_date,
            adjust_app_token: text(index, row, fields::APP_TOKEN)?.unwrap_or_else(|| default_token.to_owned()),
            os: os(index, row, fields::OS)?,
            campaign_external_id: required_text(index, row, fields::CAMPAIGN)?,
            ad_rev,
        }))
    }
}

impl Normalizer for AdjustActiveRevenueNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        let mut rows = Vec::new();
        for (index, row) in rows_of(input.payload)?.iter().enumerate() {
            if let Some(read) = Self::read(index, row, &input.account.external_id)? {
                rows.push(SourceRow::ActiveRevenue(read));
            }
        }
        Ok(rows)
    }
}
