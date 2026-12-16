use std::sync::Arc;

use async_trait::async_trait;
use contracts::ingest_raw_v1::IngestRawKind;

use crate::ingest::rows::NormalizedBatch;
use crate::ingest::sink::{BatchSink, SinkError};

// Sends each normalized batch to the store of its kind: delivery facts to the writer, by-country delivery to the
// country writer, the Campaign and Ad tree to the structure store, the Adjust cohort (plain and by country), active ad revenue
// and SKAN facts to the MMP writer.
pub struct KindRouter {
    delivery: Arc<dyn BatchSink>,
    country: Arc<dyn BatchSink>,
    structure: Arc<dyn BatchSink>,
    mmp: Arc<dyn BatchSink>,
}

impl KindRouter {
    pub fn new(
        delivery: Arc<dyn BatchSink>,
        country: Arc<dyn BatchSink>,
        structure: Arc<dyn BatchSink>,
        mmp: Arc<dyn BatchSink>,
    ) -> Self {
        Self {
            delivery,
            country,
            structure,
            mmp,
        }
    }
}

#[async_trait]
impl BatchSink for KindRouter {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        match batch.message.kind {
            IngestRawKind::Delivery => self.delivery.write(batch).await,
            IngestRawKind::DeliveryCountry => self.country.write(batch).await,
            IngestRawKind::Structure => self.structure.write(batch).await,
            IngestRawKind::Cohort
            | IngestRawKind::CohortCountry
            | IngestRawKind::ActiveAdRevenue
            | IngestRawKind::Skan => self.mmp.write(batch).await,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use sqlx::types::Uuid;

    use super::*;
    use crate::ingest::account::AccountContext;
    use crate::ingest::testing::message_for_payload;
    use crate::ingest::time::REPORTING_TIMEZONE;

    #[derive(Default)]
    struct Recording {
        kinds: Mutex<Vec<String>>,
    }

    #[async_trait]
    impl BatchSink for Recording {
        async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
            self.kinds.lock().unwrap().push(batch.message.kind.to_string());
            Ok(())
        }
    }

    fn batch(source: &str, kind: &str) -> NormalizedBatch {
        NormalizedBatch {
            message: message_for_payload(source, "act_1", kind, "2026-12-12", false, b"{}"),
            account: AccountContext {
                source: source.to_owned(),
                external_id: "act_1".to_owned(),
                ad_account_id: Some(Uuid::from_u128(1)),
                currency: Some("USD".to_owned()),
                timezone: REPORTING_TIMEZONE,
            },
            rows: Vec::new(),
            warnings: Vec::new(),
            fx_provisional: false,
        }
    }

    #[tokio::test]
    async fn every_batch_reaches_the_store_of_its_kind() {
        let delivery = Arc::new(Recording::default());
        let country = Arc::new(Recording::default());
        let structure = Arc::new(Recording::default());
        let mmp = Arc::new(Recording::default());
        let router = KindRouter::new(delivery.clone(), country.clone(), structure.clone(), mmp.clone());

        router.write(&batch("meta", "delivery")).await.unwrap();
        router.write(&batch("meta", "delivery_country")).await.unwrap();
        router.write(&batch("meta", "structure")).await.unwrap();
        router.write(&batch("adjust", "cohort")).await.unwrap();
        router.write(&batch("adjust", "cohort_country")).await.unwrap();
        router.write(&batch("adjust", "active_ad_revenue")).await.unwrap();
        router.write(&batch("adjust", "skan")).await.unwrap();

        assert_eq!(*delivery.kinds.lock().unwrap(), vec!["delivery"]);
        assert_eq!(*country.kinds.lock().unwrap(), vec!["delivery_country"]);
        assert_eq!(*structure.kinds.lock().unwrap(), vec!["structure"]);
        assert_eq!(
            *mmp.kinds.lock().unwrap(),
            vec!["cohort", "cohort_country", "active_ad_revenue", "skan"]
        );
    }
}
