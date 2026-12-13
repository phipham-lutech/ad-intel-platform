use std::fmt;

use async_trait::async_trait;

use super::rows::NormalizedBatch;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SinkError {
    // The writer will never accept this batch: it is dead-lettered.
    Rejected(String),
    // The writer failed for a reason that may pass (database down): the message stays pending and is claimed again.
    Transient(String),
}

impl fmt::Display for SinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(detail) => write!(f, "writer rejected the batch: {detail}"),
            Self::Transient(detail) => write!(f, "writer failed: {detail}"),
        }
    }
}

impl std::error::Error for SinkError {}

// What happens to a normalized batch. The writer (COPY, conditional upsert, watermark, Anomaly Hold) implements this
// trait; the consumer acknowledges a message only after `write` returned Ok.
#[async_trait]
pub trait BatchSink: Send + Sync {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError>;
}

// Stand-in until a writer is wired in: it reports what it received and stores nothing.
pub struct LogSink;

#[async_trait]
impl BatchSink for LogSink {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        tracing::info!(
            source = %batch.message.source,
            account = %batch.message.account_id,
            kind = %batch.message.kind,
            reporting_date = %batch.message.reporting_date,
            rows = batch.rows.len(),
            warnings = batch.warnings.len(),
            fx_provisional = batch.fx_provisional,
            "normalized batch received, no writer attached"
        );
        Ok(())
    }
}
