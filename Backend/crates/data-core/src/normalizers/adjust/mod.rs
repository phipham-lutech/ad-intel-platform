use std::sync::Arc;

use chrono::{DateTime, NaiveDate};
use contracts::ingest_raw_v1::{IngestRaw, IngestRawKind};

use crate::ingest::normalizer::{NormalizeError, NormalizerRegistry};
use crate::ingest::time::REPORTING_TIMEZONE;

mod active_revenue;
mod cells;
mod cohort;
mod directory;
mod fields;
#[cfg(test)]
mod pipeline_tests;
mod resolve;
#[cfg(test)]
mod resolve_tests;
mod skan;
pub mod testing;
#[cfg(test)]
mod tests;

pub use active_revenue::AdjustActiveRevenueNormalizer;
pub use cohort::{AdjustCohortNormalizer, is_finalized};
pub use directory::{AdjustDirectory, AppRef, CampaignRef, CreativeRef, PgAdjustDirectory, StaticAdjustDirectory};
pub use resolve::{
    ActiveRevenueRecord, CohortRecord, Lookups, ResolvedBatch, SkanRecord, Unmatched, UnmatchedReason, resolve,
    resolve_batch,
};
pub use skan::AdjustSkanNormalizer;

pub const SOURCE: &str = "adjust";

// Spec 7.6: a Cohort older than this many days is Finalized and is not pulled again. The same number as
// DEFAULT_COHORT_MAX_WINDOW_DAYS of the workers' Adjust puller. How far back the Evaluation reads stored rows is a
// setting of its own (COHORT_MAX_WINDOW_DAYS).
pub const DEFAULT_COHORT_MAX_WINDOW_DAYS: u32 = 14;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AdjustSettings {
    pub cohort_max_window_days: u32,
}

impl Default for AdjustSettings {
    fn default() -> Self {
        Self {
            cohort_max_window_days: DEFAULT_COHORT_MAX_WINDOW_DAYS,
        }
    }
}

// Registers the Adjust normalizers, one per payload kind, so a cohort, a cohort_country, an active_ad_revenue and a
// skan message each reach the facts of their own table and a SKAN postback can never become a Cohort row.
pub fn register(registry: &mut NormalizerRegistry, settings: AdjustSettings) {
    registry
        .register(
            SOURCE,
            IngestRawKind::Cohort,
            Arc::new(AdjustCohortNormalizer::new(settings)),
        )
        .register(
            SOURCE,
            IngestRawKind::CohortCountry,
            Arc::new(AdjustCohortNormalizer::by_country(settings)),
        )
        .register(
            SOURCE,
            IngestRawKind::ActiveAdRevenue,
            Arc::new(AdjustActiveRevenueNormalizer::new()),
        )
        .register(SOURCE, IngestRawKind::Skan, Arc::new(AdjustSkanNormalizer::new()));
}

// The Reporting Date the payload was fetched on: what "today" means for the age of a Cohort.
pub(crate) fn fetched_on(message: &IngestRaw) -> Result<NaiveDate, NormalizeError> {
    let fetched = DateTime::parse_from_rfc3339(message.fetched_at.as_str())
        .map_err(|err| NormalizeError::new(format!("fetched_at {} is not a timestamp: {err}", message.fetched_at)))?;
    Ok(fetched.with_timezone(&REPORTING_TIMEZONE).date_naive())
}
