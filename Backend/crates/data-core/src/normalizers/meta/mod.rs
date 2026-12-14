mod delivery;
mod structure;
#[cfg(test)]
mod tests;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use crate::ingest::rows::SourceRow;
use crate::normalizers::read::PageShape;

// A Graph API page: the rows under `data`, and `paging` even on an empty page.
const PAGE: PageShape = PageShape {
    containers: &["data"],
    markers: &["paging"],
};

// Meta Graph API payloads: ad-level insights (kind delivery) and the Campaign and Ad lists (kind structure).
pub struct MetaDeliveryNormalizer;

impl Normalizer for MetaDeliveryNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        delivery::delivery_rows(input)
    }
}

pub struct MetaStructureNormalizer;

impl Normalizer for MetaStructureNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        structure::structure_rows(input)
    }
}
