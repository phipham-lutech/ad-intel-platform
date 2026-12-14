use sqlx::PgConnection;

use super::evaluate::EvaluationRecord;
use crate::eval::label::{LabelStoreError, record_label_decision};

// Writes one Evaluation. The unit (eval date, level, subject, App, OS, Ad Platform) is unique, so running a day again
// replaces its row instead of adding one; the Formula Version, Score, Gates, Label and hash all follow the latest run.
// The label_history side of the decision goes with it, and converges the same way.
// Returns true when a label_history row exists for the day afterwards.
pub async fn store_evaluation(connection: &mut PgConnection, record: &EvaluationRecord) -> Result<bool, StoreError> {
    sqlx::query(
        "INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age, \
             formula_version_id, peer_group_key, peer_size, component_scores, score, gates, label, data_trust, \
             platform_only, inputs_hash) \
         VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7, $8::uuid, $9, $10, $11, $12, $13, $14, $15, $16, $17) \
         ON CONFLICT ON CONSTRAINT evaluations_unit_key DO UPDATE SET \
             cohort_age = EXCLUDED.cohort_age, formula_version_id = EXCLUDED.formula_version_id, \
             peer_group_key = EXCLUDED.peer_group_key, peer_size = EXCLUDED.peer_size, \
             component_scores = EXCLUDED.component_scores, score = EXCLUDED.score, gates = EXCLUDED.gates, \
             label = EXCLUDED.label, data_trust = EXCLUDED.data_trust, platform_only = EXCLUDED.platform_only, \
             inputs_hash = EXCLUDED.inputs_hash",
    )
    .bind(record.eval_date)
    .bind(record.subject.level.as_str())
    .bind(&record.subject.subject_id)
    .bind(&record.subject.app_id)
    .bind(record.subject.os.as_str())
    .bind(&record.subject.platform_code)
    .bind(record.cohort_age.as_str())
    .bind(&record.formula_version_id)
    .bind(&record.peer_group_key)
    .bind(record.peer_size)
    .bind(&record.component_scores)
    .bind(record.score)
    .bind(&record.gates)
    .bind(record.label.as_str())
    .bind(record.data_trust)
    .bind(record.platform_only)
    .bind(&record.inputs_hash)
    .execute(&mut *connection)
    .await?;
    let changed = record_label_decision(&mut *connection, &record.subject, record.eval_date, &record.decision).await?;
    Ok(changed)
}

#[derive(Debug)]
pub enum StoreError {
    Database(sqlx::Error),
    Label(LabelStoreError),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Database(error) => write!(f, "evaluation store query failed: {error}"),
            Self::Label(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<sqlx::Error> for StoreError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl From<LabelStoreError> for StoreError {
    fn from(error: LabelStoreError) -> Self {
        Self::Label(error)
    }
}
