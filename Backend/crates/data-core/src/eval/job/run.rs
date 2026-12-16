use std::error::Error;
use std::fmt;

use chrono::{DateTime, NaiveDate, Utc};
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::evaluate::{EvaluateError, ScopeInput, evaluate_scope};
use super::facts::ScopeContext;
use super::load::{
    AppRow, LoadError, load_account_trust, load_active_formula, load_apps, load_previous_labels, load_subjects,
};
use super::store::{StoreError, remove_unwritten, store_evaluation};
use super::window::EvalWindow;
use crate::eval::trust::SlaConfig;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RunSettings {
    pub sla: SlaConfig,
    pub window_days: u32,
    pub lookback_days: u32,
    pub revision_window_days: u32,
}

impl Default for RunSettings {
    fn default() -> Self {
        Self {
            sla: SlaConfig::DEFAULT,
            window_days: super::window::DEFAULT_WINDOW_DAYS,
            lookback_days: super::window::DEFAULT_LOOKBACK_DAYS,
            revision_window_days: crate::writer::config::DEFAULT_REVISION_WINDOW_DAYS,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SkipReason {
    // No active Formula Version for the App and OS: there is nothing to record as "the version used".
    NoActiveFormula,
    // The active Formula Version cannot be read (bad weights or thresholds).
    InvalidFormula(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SkippedScope {
    pub app_id: String,
    pub reason: SkipReason,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct RunSummary {
    pub scopes_evaluated: usize,
    pub skipped: Vec<SkippedScope>,
    pub evaluations: usize,
    pub label_changes: usize,
}

#[derive(Debug)]
pub enum RunError {
    Database(sqlx::Error),
    Load(LoadError),
    Store(StoreError),
}

impl fmt::Display for RunError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(error) => write!(f, "evaluation run failed: {error}"),
            Self::Load(error) => write!(f, "{error}"),
            Self::Store(error) => write!(f, "{error}"),
        }
    }
}

impl Error for RunError {}

impl From<sqlx::Error> for RunError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl From<LoadError> for RunError {
    fn from(error: LoadError) -> Self {
        Self::Load(error)
    }
}

impl From<StoreError> for RunError {
    fn from(error: StoreError) -> Self {
        Self::Store(error)
    }
}

// Runs the daily Evaluation of `eval_date` for the given Apps (all Apps when None). One App and OS is one transaction
// under an advisory lock, so two runs of the same day (a cohort-maturity and an mmp-hot event, a replayed event) take
// turns and the second one converges on the first one's rows. A failure of one App's database work fails the run, and
// the event that asked for it is delivered again; an App that cannot be evaluated by its own data (no active Formula
// Version) is skipped and reported.
pub async fn run_evaluation(
    pool: &PgPool,
    eval_date: NaiveDate,
    as_of: DateTime<Utc>,
    only: Option<&[Uuid]>,
    settings: &RunSettings,
) -> Result<RunSummary, RunError> {
    let apps = {
        let mut connection = pool.acquire().await?;
        load_apps(&mut connection, only).await?
    };
    let mut summary = RunSummary::default();
    for app in apps {
        run_scope(pool, &app, eval_date, as_of, settings, &mut summary).await?;
    }
    Ok(summary)
}

async fn run_scope(
    pool: &PgPool,
    app: &AppRow,
    eval_date: NaiveDate,
    as_of: DateTime<Utc>,
    settings: &RunSettings,
    summary: &mut RunSummary,
) -> Result<(), RunError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("evaluation:{}:{eval_date}", app.app_id))
        .execute(&mut *tx)
        .await?;

    let Some(formula) = load_active_formula(&mut tx, &app.app_id, app.os).await? else {
        tracing::warn!(app_id = %app.app_id, os = app.os.as_str(), "no active formula version, evaluation skipped");
        summary.skipped.push(SkippedScope {
            app_id: app.app_id.clone(),
            reason: SkipReason::NoActiveFormula,
        });
        return Ok(());
    };
    let mut window = EvalWindow::new(eval_date, app.cohort_age);
    window.window_days = settings.window_days;
    window.lookback_days = settings.lookback_days;
    window.revision_days = settings.revision_window_days;
    let subjects = load_subjects(&mut tx, app, &window).await?;
    let accounts = load_account_trust(&mut tx, &subjects, &window, as_of).await?;
    let previous_labels = load_previous_labels(&mut tx, app, eval_date).await?;
    let scope = ScopeContext {
        app_id: app.app_id.clone(),
        os: app.os,
        subscription: app.monetization == "sub",
        formula_version_id: formula.id,
        weights: formula.weights,
        thresholds: formula.thresholds,
    };
    let records = match evaluate_scope(&ScopeInput {
        scope: &scope,
        cohort_age: app.cohort_age,
        window,
        as_of,
        sla: settings.sla,
        subjects,
        accounts,
        previous_labels,
    }) {
        Ok(records) => records,
        Err(error @ (EvaluateError::Weights(_) | EvaluateError::Thresholds(_))) => {
            tracing::error!(app_id = %app.app_id, %error, "active formula version is unreadable, evaluation skipped");
            summary.skipped.push(SkippedScope {
                app_id: app.app_id.clone(),
                reason: SkipReason::InvalidFormula(error.to_string()),
            });
            return Ok(());
        }
    };
    for record in &records {
        if store_evaluation(&mut tx, record).await? {
            summary.label_changes += 1;
        }
    }
    let removed = remove_unwritten(&mut tx, &app.app_id, app.os, eval_date, &records).await?;
    tx.commit().await?;
    summary.scopes_evaluated += 1;
    summary.evaluations += records.len();
    tracing::info!(
        app_id = %app.app_id,
        os = app.os.as_str(),
        %eval_date,
        evaluations = records.len(),
        removed,
        "daily evaluation stored"
    );
    Ok(())
}
