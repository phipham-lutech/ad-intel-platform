use std::sync::Arc;

use async_trait::async_trait;
use contracts::ingest_raw_v1::IngestRawKind;

use crate::ingest::rows::NormalizedBatch;
use crate::ingest::sink::{BatchSink, SinkError};

// Sends each normalized batch to the store of its kind: delivery facts to the writer, the Campaign and Ad tree to the
// structure store. A kind with no store yet (the Adjust kinds) is rejected, so it is dead-lettered and not lost.
pub struct KindRouter {
    delivery: Arc<dyn BatchSink>,
    structure: Arc<dyn BatchSink>,
}

impl KindRouter {
    pub fn new(delivery: Arc<dyn BatchSink>, structure: Arc<dyn BatchSink>) -> Self {
        Self { delivery, structure }
    }
}

#[async_trait]
impl BatchSink for KindRouter {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        let kind = &batch.message.kind;
        if *kind == IngestRawKind::Delivery {
            self.delivery.write(batch).await
        } else if *kind == IngestRawKind::Structure {
            self.structure.write(batch).await
        } else {
            Err(SinkError::Rejected(format!("no store accepts {kind} batches yet")))
        }
    }
}

// The end of the structure chain: StructureSink has already stored the rows, nothing is left to do.
pub struct Stored;

#[async_trait]
impl BatchSink for Stored {
    async fn write(&self, _batch: &NormalizedBatch) -> Result<(), SinkError> {
        Ok(())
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
    async fn delivery_and_structure_batches_reach_their_own_store() {
        let delivery = Arc::new(Recording::default());
        let structure = Arc::new(Recording::default());
        let router = KindRouter::new(delivery.clone(), structure.clone());

        router.write(&batch("meta", "delivery")).await.unwrap();
        router.write(&batch("meta", "structure")).await.unwrap();
        router.write(&batch("meta", "delivery")).await.unwrap();

        assert_eq!(*delivery.kinds.lock().unwrap(), vec!["delivery", "delivery"]);
        assert_eq!(*structure.kinds.lock().unwrap(), vec!["structure"]);
    }

    #[tokio::test]
    async fn a_kind_without_a_store_is_rejected_so_it_is_dead_lettered() {
        let router = KindRouter::new(Arc::new(Recording::default()), Arc::new(Recording::default()));
        let result = router.write(&batch("adjust", "cohort")).await;
        assert!(matches!(result, Err(SinkError::Rejected(detail)) if detail.contains("cohort")));
    }
}
