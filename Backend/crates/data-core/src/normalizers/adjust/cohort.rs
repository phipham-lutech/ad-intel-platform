use chrono::NaiveDate;
use serde_json::Value;

use crate::ingest::country::country_code;
use crate::ingest::mmp::SourceCohortRow;
use crate::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use crate::ingest::rows::SourceRow;

use super::cells::{age_series, count, date, ensure_object, os, required_text, rows_of, text};
use super::{AdjustSettings, fetched_on, fields};

// A Cohort is Finalized once the pull that carries it reaches the end of the Cohort window: the cohort-maturity pull
// of that day is the last one the puller makes for it, so waiting for a day past the window would leave the flag unset.
pub fn is_finalized(install_date: NaiveDate, fetched_on: NaiveDate, max_window_days: u32) -> bool {
    (fetched_on - install_date).num_days() >= i64::from(max_window_days)
}

// Adjust Cohort rows (kind cohort): Attributed Installs, Ad/IAP/Subscription Revenue per Cohort Age, retention and the
// MMP clicks and impressions, by install day, Campaign and optionally Creative. Pending and Zero stay apart: an absent
// or null column becomes None, a delivered 0 becomes Some(0). SKAN columns are ignored here by construction.
// The by-country variant (kind cohort_country) reads the same columns plus the country, ZZ when Adjust has none.
pub struct AdjustCohortNormalizer {
    settings: AdjustSettings,
    by_country: bool,
}

impl AdjustCohortNormalizer {
    pub fn new(settings: AdjustSettings) -> Self {
        Self {
            settings,
            by_country: false,
        }
    }

    pub fn by_country(settings: AdjustSettings) -> Self {
        Self {
            settings,
            by_country: true,
        }
    }

    fn read(
        &self,
        index: usize,
        row: &Value,
        default_token: &str,
        fetched_on: NaiveDate,
    ) -> Result<SourceCohortRow, NormalizeError> {
        ensure_object(index, row)?;
        let install_date = date(index, row, fields::DAY)?;
        Ok(SourceCohortRow {
            install_date,
            adjust_app_token: text(index, row, fields::APP_TOKEN)?.unwrap_or_else(|| default_token.to_owned()),
            os: os(index, row, fields::OS)?,
            campaign_external_id: required_text(index, row, fields::CAMPAIGN)?,
            creative_external_id: text(index, row, fields::CREATIVE)?,
            country_code: if self.by_country {
                Some(country_code(text(index, row, fields::COUNTRY)?.as_deref()))
            } else {
                None
            },
            attributed_installs: count(index, row, fields::INSTALLS)?,
            ad_rev: age_series(index, row, &fields::AD_REVENUE)?,
            iap_rev: age_series(index, row, &fields::IAP_REVENUE)?,
            sub_rev: age_series(index, row, &fields::SUB_REVENUE)?,
            retention: age_series(index, row, &fields::RETENTION)?,
            mmp_clicks: count(index, row, fields::CLICKS)?,
            mmp_impressions: count(index, row, fields::IMPRESSIONS)?,
            finalized: is_finalized(install_date, fetched_on, self.settings.cohort_max_window_days),
        })
    }
}

impl Normalizer for AdjustCohortNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        let fetched_on = fetched_on(input.message)?;
        rows_of(input.payload)?
            .iter()
            .enumerate()
            .map(|(index, row)| {
                self.read(index, row, &input.account.external_id, fetched_on)
                    .map(|row| SourceRow::Cohort(Box::new(row)))
            })
            .collect()
    }
}
