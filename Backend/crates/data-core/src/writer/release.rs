use std::collections::{BTreeMap, HashSet};

use async_trait::async_trait;
use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use sqlx::types::Uuid;

use super::PgWriter;
use crate::ingest::error::ProcessError;
use crate::ingest::pipeline::Pipeline;
use crate::ingest::rows::NormalizedBatch;
use crate::ingest::sink::SinkError;
use crate::ingest::time::ReportingSlot;

// Turns an ingest.raw message back into the batch it describes: reads the Raw Payload from R2 and normalizes it again.
#[async_trait]
pub trait HeldBatchLoader: Send + Sync {
    async fn load(&self, message: &str) -> Result<NormalizedBatch, ProcessError>;
}

#[async_trait]
impl HeldBatchLoader for Pipeline {
    async fn load(&self, message: &str) -> Result<NormalizedBatch, ProcessError> {
        self.process(message).await
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ReleaseReport {
    // Held payloads that were read again and written.
    pub applied: usize,
    pub failed: usize,
}

type HeldRow = (
    String,
    String,
    Uuid,
    NaiveDate,
    i16,
    String,
    String,
    bool,
    bool,
    DateTime<Utc>,
);

struct HeldPayload {
    source: String,
    account_external_id: String,
    sha256: String,
    r2_key: String,
    fx_provisional: bool,
    hourly_unavailable: bool,
    fetched_at: DateTime<Utc>,
    slots: HashSet<ReportingSlot>,
}

impl HeldPayload {
    // The message the worker published for this payload. Only the fields that decide how the payload is read are real;
    // `hours` stays empty because the write is narrowed to `slots`.
    fn message(&self) -> Result<String, SinkError> {
        let reporting_date = self
            .r2_key
            .split('/')
            .nth(2)
            .ok_or_else(|| SinkError::Rejected(format!("r2_key {} has no reporting date", self.r2_key)))?;
        Ok(serde_json::json!({
            "schema_version": 1,
            "source": self.source,
            "account_id": self.account_external_id,
            "kind": "delivery",
            "reporting_date": reporting_date,
            "hours": [],
            "hourly_unavailable": self.hourly_unavailable,
            "r2_key": self.r2_key,
            "sha256": self.sha256,
            "fetched_at": self.fetched_at.to_rfc3339_opts(SecondsFormat::Micros, true),
            "fx_provisional": self.fx_provisional,
        })
        .to_string())
    }
}

impl PgWriter {
    // FR-ING-08, manual release. An operator releasing a hold only changes anomaly_holds; the batch it held is still
    // unwritten. This finds the Reporting Hours whose watermark is anomaly_hold although every hold on them is
    // released, reads each stored payload again and writes those hours (and only those). Run it on a timer.
    pub async fn apply_released_holds(&self, loader: &dyn HeldBatchLoader) -> Result<ReleaseReport, SinkError> {
        let rows: Vec<HeldRow> = sqlx::query_as(
            "SELECT m.source, a.external_id, m.ad_account_id, m.reporting_date, m.reporting_hour, m.payload_sha256, \
                    m.r2_key, m.fx_provisional, m.hourly_unavailable, m.last_synced_at \
             FROM ingestion_watermarks m JOIN ad_accounts a ON a.id = m.ad_account_id \
             WHERE m.kind = 'delivery' AND m.status = 'anomaly_hold' AND m.payload_sha256 IS NOT NULL \
               AND m.r2_key IS NOT NULL AND m.last_synced_at IS NOT NULL \
               AND EXISTS (SELECT 1 FROM anomaly_holds h \
                 WHERE h.source = m.source AND h.ad_account_id = m.ad_account_id \
                 AND h.reporting_date = m.reporting_date AND h.reporting_hour = m.reporting_hour \
                 AND h.kind = m.kind AND h.status = 'released') \
               AND NOT EXISTS (SELECT 1 FROM anomaly_holds h WHERE h.source = m.source \
                 AND h.ad_account_id = m.ad_account_id AND h.reporting_date = m.reporting_date \
                 AND h.reporting_hour = m.reporting_hour AND h.kind = m.kind AND h.status = 'open') \
             ORDER BY m.last_synced_at, m.reporting_date, m.reporting_hour",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|err| SinkError::Transient(err.to_string()))?;

        let mut payloads: BTreeMap<(Uuid, String), HeldPayload> = BTreeMap::new();
        for (source, external_id, ad_account_id, date, hour, sha256, r2_key, fx_provisional, hourly, fetched_at) in rows
        {
            let Ok(hour) = u8::try_from(hour) else { continue };
            payloads
                .entry((ad_account_id, r2_key.clone()))
                .or_insert_with(|| HeldPayload {
                    source,
                    account_external_id: external_id,
                    sha256,
                    r2_key,
                    fx_provisional,
                    hourly_unavailable: hourly,
                    fetched_at,
                    slots: HashSet::new(),
                })
                .slots
                .insert(ReportingSlot { date, hour });
        }

        let mut report = ReleaseReport::default();
        for payload in payloads.values() {
            match self.apply_payload(loader, payload).await {
                Ok(()) => report.applied += 1,
                Err(err) => {
                    let r2_key = &payload.r2_key;
                    tracing::warn!(%r2_key, %err, "a released hold could not be applied, it is retried");
                    report.failed += 1;
                }
            }
        }
        Ok(report)
    }

    async fn apply_payload(&self, loader: &dyn HeldBatchLoader, payload: &HeldPayload) -> Result<(), SinkError> {
        let batch = loader
            .load(&payload.message()?)
            .await
            .map_err(|err| SinkError::Transient(err.to_string()))?;
        self.write_batch(&batch, Some(&payload.slots)).await?;
        Ok(())
    }
}
