use std::error::Error;
use std::fmt;

use chrono::{DateTime, NaiveDate, Utc};
use sqlx::PgPool;
use sqlx::types::Uuid;

use rust_decimal::Decimal;

use super::evaluate::{EvaluateError, ScopeInput, evaluate_scope};
use super::facts::{ScopeContext, SubjectFacts};
use super::load::{
    AppRow, FormulaRow, LoadError, insert_default_formula, load_account_trust, load_active_formula, load_apps,
    load_previous_labels, load_subjects,
};
use super::measure::{active_days, cumulative_installs, cumulative_spend};
use super::preset::{MIN_CALIBRATION_SAMPLE, calibrated_thresholds, default_weights};
use super::store::{StoreError, remove_unwritten, store_evaluation};
use super::window::EvalWindow;
use crate::eval::label::GateThresholds;
use crate::eval::lift::LiftStoreError;
use crate::eval::score::Level;
use crate::eval::trust::SlaConfig;
use crate::metrics::Reading;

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
    // Rows of lift_results stored for the day; only the event-driven run computes the Lift.
    pub lift_rows: usize,
}

#[derive(Debug)]
pub enum RunError {
    Database(sqlx::Error),
    Load(LoadError),
    Store(StoreError),
    Lift(LiftStoreError),
}

impl fmt::Display for RunError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(error) => write!(f, "evaluation run failed: {error}"),
            Self::Load(error) => write!(f, "{error}"),
            Self::Store(error) => write!(f, "{error}"),
            Self::Lift(error) => write!(f, "{error}"),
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

impl From<LiftStoreError> for RunError {
    fn from(error: LiftStoreError) -> Self {
        Self::Lift(error)
    }
}

#[derive(Default)]
struct Sample {
    spends: Vec<Decimal>,
    installs: Vec<Decimal>,
}

impl Sample {
    fn add(&mut self, spend: Decimal, installs: Option<Decimal>) {
        self.spends.push(spend);
        self.installs.extend(installs);
    }
}

// The active Formula Version of the App and OS, or else the active default of the OS. With none, the App gets one built from its monetization and its own
// scale (docs/specs/2026-12-17-campaign-evaluation-list.md), so every App with a monetization is evaluated. The
// calibration reads Campaigns only: they have Adjust figures, and a Creative may share its Spend with them.
async fn ensure_formula(
    tx: &mut sqlx::PgConnection,
    app: &AppRow,
    window: &EvalWindow,
    subjects: &[SubjectFacts],
) -> Result<FormulaRow, LoadError> {
    if let Some(formula) = load_active_formula(tx, &app.app_id, app.os).await? {
        return Ok(formula);
    }
    let subscription = app.monetization == "sub";
    let min_days = GateThresholds::spec_default(app.os, subscription).min_days;
    let (mut established, mut everyone) = (Sample::default(), Sample::default());
    for facts in subjects.iter().filter(|facts| facts.level == Level::Campaign) {
        let Reading::Known(spend) = cumulative_spend(facts, window) else {
            continue;
        };
        if spend <= Decimal::ZERO {
            continue;
        }
        let installs = match cumulative_installs(facts, window, false) {
            Reading::Known(count) => Some(count),
            Reading::Pending => None,
        };
        everyone.add(spend, installs);
        if active_days(facts, window) >= min_days {
            established.add(spend, installs);
        }
    }
    // A median of Campaigns that have run long enough, else of every Campaign that has spent, else the spec defaults.
    let sample = if established.spends.len() >= MIN_CALIBRATION_SAMPLE {
        established
    } else {
        everyone
    };
    let weights = default_weights(&app.monetization);
    let thresholds = calibrated_thresholds(subscription, &sample.spends, &sample.installs);
    tracing::info!(app_id = %app.app_id, os = app.os.as_str(), "no active formula version, a default one is created");
    insert_default_formula(tx, &app.app_id, app.os, &weights, &thresholds).await
}

// Runs the daily Evaluation of `eval_date` for the given Apps (all Apps when None). One App and OS is one transaction
// under an advisory lock, so two runs of the same day (a cohort-maturity and an mmp-hot event, a replayed event) take
// turns and the second one converges on the first one's rows. A failure of one App's database work fails the run, and
// the event that asked for it is delivered again; an App whose active Formula Version cannot be read is skipped and
// reported. An App and OS with no Formula Version at all gets a default one first (see ensure_formula).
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

    let mut window = EvalWindow::new(eval_date, app.cohort_age);
    window.window_days = settings.window_days;
    window.lookback_days = settings.lookback_days;
    window.revision_days = settings.revision_window_days;
    let subjects = load_subjects(&mut tx, app, &window).await?;
    let formula = ensure_formula(&mut tx, app, &window, &subjects).await?;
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
