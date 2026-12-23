use std::error::Error;
use std::fmt;

use rust_decimal::Decimal;
use sqlx::types::chrono::NaiveDate;
use sqlx::{PgConnection, PgPool, Postgres, QueryBuilder};

use super::compute::{AttributeReading, AttributeSource, LiftRow, LiftSample, compute_lift};
use crate::eval::label::Label;
use crate::eval::score::{CohortAge, Os};

const INSERT_CHUNK: usize = 1000;

#[derive(Debug)]
pub enum LiftStoreError {
    Database(sqlx::Error),
    // A stored text that is not one of the values the schema allows; the check constraints make this unreachable
    // unless the schema and this code drift apart.
    UnknownValue { column: &'static str, value: String },
    CountOutOfRange,
}

impl fmt::Display for LiftStoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(error) => write!(f, "lift store query failed: {error}"),
            Self::UnknownValue { column, value } => write!(f, "lift store read an unknown {column} '{value}'"),
            Self::CountOutOfRange => f.write_str("lift store cannot store a sample size beyond the integer column"),
        }
    }
}

impl Error for LiftStoreError {}

impl From<sqlx::Error> for LiftStoreError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

type EvaluationRow = (
    String,
    String,
    String,
    String,
    String,
    bool,
    String,
    String,
    String,
    String,
    Decimal,
);

fn parse_os(text: &str) -> Result<Os, LiftStoreError> {
    match text {
        "android" => Ok(Os::Android),
        "ios" => Ok(Os::Ios),
        _ => Err(unknown("os", text)),
    }
}

fn parse_cohort_age(text: &str) -> Result<CohortAge, LiftStoreError> {
    [
        CohortAge::D0,
        CohortAge::D1,
        CohortAge::D3,
        CohortAge::D7,
        CohortAge::D14,
        CohortAge::D30,
    ]
    .into_iter()
    .find(|age| age.as_str() == text)
    .ok_or_else(|| unknown("cohort_age", text))
}

fn parse_source(text: &str) -> Result<AttributeSource, LiftStoreError> {
    AttributeSource::parse(text).ok_or_else(|| unknown("source", text))
}

fn unknown(column: &'static str, value: &str) -> LiftStoreError {
    LiftStoreError::UnknownValue {
        column,
        value: value.to_owned(),
    }
}

// The scored Creative Evaluations of `eval_date` with their effective Attributes. Learning Evaluations are left out in
// SQL, since Lift never counts them. Only the Evaluation of that exact day is read: Evaluations are daily, and a
// Creative with no Evaluation that day was not scored that day.
pub async fn load_lift_samples(
    connection: &mut PgConnection,
    eval_date: NaiveDate,
) -> Result<Vec<LiftSample>, LiftStoreError> {
    let rows: Vec<EvaluationRow> = sqlx::query_as(
        "SELECT e.subject_id::text, e.app_id::text, e.os, e.platform_code, e.cohort_age, e.platform_only, e.label, \
                a.attribute, a.value, a.source, a.confidence \
         FROM evaluations e \
         JOIN creative_attributes_effective a ON a.creative_id = e.subject_id \
         WHERE e.level = 'creative' AND e.eval_date = $1 AND e.label <> 'learning' \
         ORDER BY e.subject_id, e.app_id, e.os, e.platform_code, a.attribute",
    )
    .bind(eval_date)
    .fetch_all(&mut *connection)
    .await?;

    let mut samples: Vec<LiftSample> = Vec::new();
    let mut current: Option<(String, String, String, String)> = None;
    for (
        subject_id,
        app_id,
        os,
        platform_code,
        cohort_age,
        platform_only,
        label,
        attribute,
        value,
        source,
        confidence,
    ) in rows
    {
        let reading = AttributeReading {
            attribute,
            value,
            source: parse_source(&source)?,
            confidence,
        };
        let key = (subject_id, app_id, os, platform_code);
        if current.as_ref() == Some(&key)
            && let Some(sample) = samples.last_mut()
        {
            sample.attributes.push(reading);
            continue;
        }
        samples.push(LiftSample {
            app_id: key.1.clone(),
            os: parse_os(&key.2)?,
            platform_code: key.3.clone(),
            cohort_age: parse_cohort_age(&cohort_age)?,
            platform_only,
            label: label.parse::<Label>().map_err(|error| unknown("label", &error.0))?,
            attributes: vec![reading],
        });
        current = Some(key);
    }
    Ok(samples)
}

// Replaces every lift_results row of `computed_on` with `rows`, so running a day again converges on the same table.
// Returns how many rows were written. The caller owns the transaction.
pub async fn replace_lift_results(
    connection: &mut PgConnection,
    computed_on: NaiveDate,
    rows: &[LiftRow],
) -> Result<usize, LiftStoreError> {
    sqlx::query("DELETE FROM lift_results WHERE computed_on = $1")
        .bind(computed_on)
        .execute(&mut *connection)
        .await?;
    for chunk in rows.chunks(INSERT_CHUNK) {
        let mut builder: QueryBuilder<Postgres> = QueryBuilder::new(
            "INSERT INTO lift_results (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value, \
             with_n, without_n, win_rate_with, win_rate_without, lift, ci_low, ci_high) ",
        );
        let mut counts = Vec::with_capacity(chunk.len());
        for row in chunk {
            let with_n = i32::try_from(row.with_n).map_err(|_| LiftStoreError::CountOutOfRange)?;
            let without_n = i32::try_from(row.without_n).map_err(|_| LiftStoreError::CountOutOfRange)?;
            counts.push((with_n, without_n));
        }
        builder.push_values(chunk.iter().zip(counts), |mut values, (row, (with_n, without_n))| {
            values
                .push_bind(computed_on)
                .push_bind(row.basis.as_str())
                .push_bind(row.app_id.as_str())
                .push_unseparated("::uuid")
                .push_bind(row.os.as_str())
                .push_bind(row.platform_code.as_str())
                .push_bind(row.cohort_age.as_str())
                .push_bind(row.attribute.as_str())
                .push_bind(row.value.as_str())
                .push_bind(with_n)
                .push_bind(without_n)
                .push_bind(row.win_rate_with)
                .push_bind(row.win_rate_without)
                .push_bind(row.lift)
                .push_bind(row.ci_low)
                .push_bind(row.ci_high);
        });
        builder.build().execute(&mut *connection).await?;
    }
    Ok(rows.len())
}

// The daily Lift job for one date: reads the Evaluations, computes and replaces the day's rows in one transaction.
// Two runs of the same day take turns on an advisory lock, so the second one replaces the rows instead of colliding.
pub async fn compute_and_store_lift(pool: &PgPool, computed_on: NaiveDate) -> Result<usize, LiftStoreError> {
    let mut transaction = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("lift:{computed_on}"))
        .execute(&mut *transaction)
        .await?;
    let samples = load_lift_samples(&mut transaction, computed_on).await?;
    let rows = compute_lift(&samples);
    let written = replace_lift_results(&mut transaction, computed_on, &rows).await?;
    transaction.commit().await?;
    Ok(written)
}
