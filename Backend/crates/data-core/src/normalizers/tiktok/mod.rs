mod country;
mod delivery;
mod structure;
#[cfg(test)]
mod tests;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use crate::ingest::rows::SourceRow;
use crate::normalizers::read::PageShape;

// A report or list response: the rows under `data.list`, or `list` once a puller has unwrapped `data`.
const PAGE: PageShape = PageShape {
    containers: &["data.list", "list"],
    markers: &["data.page_info", "page_info"],
};

// TikTok Business API payloads: the ad-level hourly report (kind delivery) and the Campaign and Ad lists (kind
// structure).
pub struct TiktokDeliveryNormalizer;

impl Normalizer for TiktokDeliveryNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        delivery::delivery_rows(input)
    }
}

// kind delivery_country: one row per Campaign, country and Ad Account calendar day.
pub struct TiktokDeliveryCountryNormalizer;

impl Normalizer for TiktokDeliveryCountryNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        country::country_rows(input)
    }
}

pub struct TiktokStructureNormalizer;

impl Normalizer for TiktokStructureNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        structure::structure_rows(input)
    }
}
