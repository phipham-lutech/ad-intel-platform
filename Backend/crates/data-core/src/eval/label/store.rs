use std::error::Error;
use std::fmt;

use sqlx::PgExecutor;
use sqlx::types::chrono::NaiveDate;

use super::decide::LabelDecision;
use super::history::{LabelHistoryRow, LabelSubject};
use super::kind::{Label, UnknownLabel};

#[derive(Debug)]
pub enum LabelStoreError {
    Database(sqlx::Error),
    UnknownLabel(UnknownLabel),
}

impl fmt::Display for LabelStoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(error) => write!(f, "label store query failed: {error}"),
            Self::UnknownLabel(error) => write!(f, "label store read a bad label: {error}"),
        }
    }
}

impl Error for LabelStoreError {}

impl From<sqlx::Error> for LabelStoreError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl From<UnknownLabel> for LabelStoreError {
    fn from(error: UnknownLabel) -> Self {
        Self::UnknownLabel(error)
    }
}

// The Label of the latest Evaluation of the subject before `eval_date`: what "yesterday's Label" means for the rules
// of spec 7.5. A day without an Evaluation does not reset the Label, so the latest earlier one is used. None when the
// subject has never been evaluated.
pub async fn previous_label<'e>(
    executor: impl PgExecutor<'e>,
    subject: &LabelSubject,
    eval_date: NaiveDate,
) -> Result<Option<Label>, LabelStoreError> {
    let stored: Option<String> = sqlx::query_scalar(
        "SELECT label FROM evaluations \
         WHERE level = $1 AND subject_id = $2::uuid AND app_id = $3::uuid AND os = $4 AND platform_code = $5 \
           AND eval_date < $6 \
         ORDER BY eval_date DESC LIMIT 1",
    )
    .bind(subject.level.as_str())
    .bind(&subject.subject_id)
    .bind(&subject.app_id)
    .bind(subject.os.as_str())
    .bind(&subject.platform_code)
    .bind(eval_date)
    .fetch_optional(executor)
    .await?;
    stored.map(|text| text.parse::<Label>()).transpose().map_err(Into::into)
}

// Writes the label_history side of a decision, and nothing else.
//   - Label changed: one row for (subject, changed_on), replacing the row of an earlier run of the same day.
//   - Label unchanged: no row, and a row left by an earlier run of the same day is removed, so running a day again
//     converges on the same history.
// Returns true when a history row exists for that day afterwards.
pub async fn record_label_decision<'e>(
    executor: impl PgExecutor<'e>,
    subject: &LabelSubject,
    changed_on: NaiveDate,
    decision: &LabelDecision,
) -> Result<bool, LabelStoreError> {
    match decision.history_row(subject, changed_on) {
        Some(row) => {
            upsert_history_row(executor, &row).await?;
            Ok(true)
        }
        None => {
            delete_history_row(executor, subject, changed_on).await?;
            Ok(false)
        }
    }
}

async fn upsert_history_row<'e>(executor: impl PgExecutor<'e>, row: &LabelHistoryRow) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO label_history (level, subject_id, app_id, os, platform_code, from_label, to_label, changed_on, reason) \
         VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9) \
         ON CONFLICT ON CONSTRAINT label_history_unit_day_key \
         DO UPDATE SET from_label = EXCLUDED.from_label, to_label = EXCLUDED.to_label, reason = EXCLUDED.reason",
    )
    .bind(row.level.as_str())
    .bind(&row.subject_id)
    .bind(&row.app_id)
    .bind(row.os.as_str())
    .bind(&row.platform_code)
    .bind(row.from_label.map(Label::as_str))
    .bind(row.to_label.as_str())
    .bind(row.changed_on)
    .bind(&row.reason)
    .execute(executor)
    .await?;
    Ok(())
}

async fn delete_history_row<'e>(
    executor: impl PgExecutor<'e>,
    subject: &LabelSubject,
    changed_on: NaiveDate,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "DELETE FROM label_history \
         WHERE level = $1 AND subject_id = $2::uuid AND app_id = $3::uuid AND os = $4 AND platform_code = $5 \
           AND changed_on = $6",
    )
    .bind(subject.level.as_str())
    .bind(&subject.subject_id)
    .bind(&subject.app_id)
    .bind(subject.os.as_str())
    .bind(&subject.platform_code)
    .bind(changed_on)
    .execute(executor)
    .await?;
    Ok(())
}
