// The end of the structure chain: once the Campaign, Ad and Platform Media of an Ad Account are stored, the watermark
// the puller opened for that day (hour 0, kind structure) turns ok, so Data Health stops listing it as a gap. A payload
// fetched before the one already recorded leaves the watermark alone. A structure payload is a snapshot of the whole
// Ad Account, so it also closes the earlier days whose pull never arrived. It runs after the structure transaction
// committed; if it fails the message is retried and the structure upsert, which changes nothing the second time, runs
// again.

use async_trait::async_trait;
use chrono::{DateTime, NaiveDate};
use sqlx::PgPool;

use crate::ingest::rows::NormalizedBatch;
use crate::ingest::sink::{BatchSink, SinkError};

use super::failure::Failure;

pub struct PgStructureWatermark {
    pool: PgPool,
}

impl PgStructureWatermark {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl BatchSink for PgStructureWatermark {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        let message = &batch.message;
        let ad_account_id = batch.account.ad_account_id.ok_or_else(|| {
            SinkError::Rejected(format!(
                "a structure batch of {} needs an Ad Account row",
                message.account_id
            ))
        })?;
        let reporting_date = NaiveDate::parse_from_str(message.reporting_date.as_str(), "%Y-%m-%d")
            .map_err(|err| SinkError::Rejected(format!("reporting_date is not a date: {err}")))?;
        let fetched_at = DateTime::parse_from_rfc3339(message.fetched_at.as_str())
            .map_err(|err| SinkError::Rejected(format!("fetched_at is not a timestamp: {err}")))?;
        let mut tx = self.pool.begin().await.map_err(database)?;
        sqlx::query(
            "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status, \
               payload_sha256, r2_key, last_synced_at) \
             VALUES ($1, $2, $3, 0, 'structure', 'ok', $4, $5, $6) \
             ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO UPDATE SET \
               status = 'ok', payload_sha256 = EXCLUDED.payload_sha256, r2_key = EXCLUDED.r2_key, \
               last_synced_at = EXCLUDED.last_synced_at \
             WHERE ingestion_watermarks.last_synced_at IS NULL \
                OR ingestion_watermarks.last_synced_at <= EXCLUDED.last_synced_at",
        )
        .bind(message.source.as_str())
        .bind(ad_account_id)
        .bind(reporting_date)
        .bind(message.sha256.as_str())
        .bind(message.r2_key.as_str())
        .bind(fetched_at)
        .execute(&mut *tx)
        .await
        .map_err(database)?;
        sqlx::query(
            "UPDATE ingestion_watermarks SET status = 'ok' \
             WHERE source = $1 AND ad_account_id = $2 AND kind = 'structure' AND reporting_date < $3 \
               AND status IN ('pending', 'gap_retrying')",
        )
        .bind(message.source.as_str())
        .bind(ad_account_id)
        .bind(reporting_date)
        .execute(&mut *tx)
        .await
        .map_err(database)?;
        tx.commit().await.map_err(database)?;
        Ok(())
    }
}

fn database(err: sqlx::Error) -> SinkError {
    Failure::Database(err).into_sink()
}
