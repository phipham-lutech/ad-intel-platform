use chrono::NaiveDate;
use sqlx::PgConnection;

use super::evaluate::EvaluationRecord;
use crate::eval::label::{LabelStoreError, record_label_decision};
use crate::eval::score::Os;

// Writes one Evaluation. The unit (eval date, level, subject, App, OS, Ad Platform) is unique, so running a day again
// replaces its row instead of adding one; the Formula Version, Score, Gates, Label and hash all follow the latest run.
// The label_history side of the decision goes with it, and converges the same way.
// Returns true when a label_history row exists for the day afterwards.
pub async fn store_evaluation(connection: &mut PgConnection, record: &EvaluationRecord) -> Result<bool, StoreError> {
    sqlx::query(
        "INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age, \
             formula_version_id, peer_group_key, peer_size, component_scores, score, gates, label, data_trust, \
             platform_only, inputs_hash, opportunity) \
         VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7, $8::uuid, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) \
         ON CONFLICT ON CONSTRAINT evaluations_unit_key DO UPDATE SET \
             cohort_age = EXCLUDED.cohort_age, formula_version_id = EXCLUDED.formula_version_id, \
             peer_group_key = EXCLUDED.peer_group_key, peer_size = EXCLUDED.peer_size, \
             component_scores = EXCLUDED.component_scores, score = EXCLUDED.score, gates = EXCLUDED.gates, \
             label = EXCLUDED.label, data_trust = EXCLUDED.data_trust, platform_only = EXCLUDED.platform_only, \
             inputs_hash = EXCLUDED.inputs_hash, opportunity = EXCLUDED.opportunity",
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
    .bind(record.opportunity)
    .execute(&mut *connection)
    .await?;
    let changed = record_label_decision(&mut *connection, &record.subject, record.eval_date, &record.decision).await?;
    Ok(changed)
}

// Removes the Evaluations and label_history rows of `eval_date` in one App and OS whose subject is not among `written`,
// so a re-run converges on its own result: a subject found by an earlier run of the day but not by this one (its Spend
// revised to 0, its Campaign Mapped to another App) leaves nothing behind for that day. An Evaluation a Recommendation
// points at is kept, since that Recommendation was shown on it. Returns the number of Evaluations removed.
pub async fn remove_unwritten(
    connection: &mut PgConnection,
    app_id: &str,
    os: Os,
    eval_date: NaiveDate,
    written: &[EvaluationRecord],
) -> Result<u64, StoreError> {
    let levels: Vec<&str> = written.iter().map(|record| record.subject.level.as_str()).collect();
    let subjects: Vec<&str> = written
        .iter()
        .map(|record| record.subject.subject_id.as_str())
        .collect();
    let platforms: Vec<&str> = written
        .iter()
        .map(|record| record.subject.platform_code.as_str())
        .collect();
    let unwritten = "NOT EXISTS (SELECT 1 FROM unnest($4::text[], $5::uuid[], $6::text[]) AS kept(level, subject_id, \
         platform_code) WHERE kept.level = t.level AND kept.subject_id = t.subject_id \
         AND kept.platform_code = t.platform_code)";
    let removed = sqlx::query(&format!(
        "DELETE FROM evaluations t WHERE t.eval_date = $1 AND t.app_id = $2::uuid AND t.os = $3 AND {unwritten} \
         AND NOT EXISTS (SELECT 1 FROM recommendations r WHERE r.evaluation_id = t.id)"
    ))
    .bind(eval_date)
    .bind(app_id)
    .bind(os.as_str())
    .bind(&levels)
    .bind(&subjects)
    .bind(&platforms)
    .execute(&mut *connection)
    .await?
    .rows_affected();
    sqlx::query(&format!(
        "DELETE FROM label_history t WHERE t.changed_on = $1 AND t.app_id = $2::uuid AND t.os = $3 AND {unwritten}"
    ))
    .bind(eval_date)
    .bind(app_id)
    .bind(os.as_str())
    .bind(&levels)
    .bind(&subjects)
    .bind(&platforms)
    .execute(&mut *connection)
    .await?;
    Ok(removed)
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
