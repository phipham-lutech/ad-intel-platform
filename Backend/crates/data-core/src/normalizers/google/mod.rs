mod country;
mod delivery;
mod structure;
#[cfg(test)]
mod tests;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use crate::ingest::rows::SourceRow;
use crate::normalizers::read::PageShape;

// A `googleAds:search` page: the rows under `results`, which Google leaves out of an empty page while still sending
// `fieldMask` (and `totalResultsCount` when asked).
const PAGE: PageShape = PageShape {
    containers: &["results"],
    markers: &["fieldMask", "totalResultsCount", "queryResourceConsumption"],
};

// Google Ads API payloads: `googleAds:search` delivery rows (kind delivery) and the Campaign, Ad and asset lists (kind
// structure).
pub struct GoogleDeliveryNormalizer;

impl Normalizer for GoogleDeliveryNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        delivery::delivery_rows(input)
    }
}

// kind delivery_country: one row per Campaign, country and Ad Account calendar day.
pub struct GoogleDeliveryCountryNormalizer;

impl Normalizer for GoogleDeliveryCountryNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        country::country_rows(input)
    }
}

pub struct GoogleStructureNormalizer;

impl Normalizer for GoogleStructureNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        structure::structure_rows(input)
    }
}
