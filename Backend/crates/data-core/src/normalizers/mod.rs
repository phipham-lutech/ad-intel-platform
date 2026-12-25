pub mod adjust;
pub mod google;
pub mod meta;
pub mod read;
mod store_link;
#[cfg(test)]
mod testing;
pub mod tiktok;

use std::sync::Arc;

use contracts::ingest_raw_v1::IngestRawKind;

use crate::ingest::normalizer::NormalizerRegistry;

pub use google::{GoogleDeliveryCountryNormalizer, GoogleDeliveryNormalizer, GoogleStructureNormalizer};
pub use meta::{MetaDeliveryCountryNormalizer, MetaDeliveryNormalizer, MetaStructureNormalizer};
pub use tiktok::{TiktokDeliveryCountryNormalizer, TiktokDeliveryNormalizer, TiktokStructureNormalizer};

// Registers the delivery, by-country delivery and structure normalizer of every Ad Platform (Meta, Google, TikTok).
// Adjust is registered by its own module.
pub fn register_ad_platform_normalizers(registry: &mut NormalizerRegistry) {
    registry
        .register("meta", IngestRawKind::Delivery, Arc::new(MetaDeliveryNormalizer))
        .register("meta", IngestRawKind::Structure, Arc::new(MetaStructureNormalizer))
        .register(
            "meta",
            IngestRawKind::DeliveryCountry,
            Arc::new(MetaDeliveryCountryNormalizer),
        )
        .register("google", IngestRawKind::Delivery, Arc::new(GoogleDeliveryNormalizer))
        .register(
            "google",
            IngestRawKind::DeliveryCountry,
            Arc::new(GoogleDeliveryCountryNormalizer),
        )
        .register("google", IngestRawKind::Structure, Arc::new(GoogleStructureNormalizer))
        .register("tiktok", IngestRawKind::Delivery, Arc::new(TiktokDeliveryNormalizer))
        .register(
            "tiktok",
            IngestRawKind::DeliveryCountry,
            Arc::new(TiktokDeliveryCountryNormalizer),
        )
        .register("tiktok", IngestRawKind::Structure, Arc::new(TiktokStructureNormalizer));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_ad_platform_has_a_delivery_a_by_country_and_a_structure_normalizer() {
        let mut registry = NormalizerRegistry::new();
        register_ad_platform_normalizers(&mut registry);
        assert_eq!(registry.len(), 9);
        for source in ["meta", "google", "tiktok"] {
            for kind in [
                IngestRawKind::Delivery,
                IngestRawKind::DeliveryCountry,
                IngestRawKind::Structure,
            ] {
                assert!(registry.get(source, kind).is_some(), "{source} {kind}");
            }
        }
        assert!(registry.get("adjust", IngestRawKind::Cohort).is_none());
        assert!(registry.get("meta", IngestRawKind::Cohort).is_none());
    }
}
