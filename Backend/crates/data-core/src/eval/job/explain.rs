use chrono::{DateTime, NaiveDate, Utc};
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::evaluate::{EvaluateError, EvaluatedSubject, ScopeInput, evaluate_scope_measured};
use super::facts::ScopeContext;
use super::load::{LoadError, load_account_trust, load_apps, load_formula_by_id, load_previous_labels, load_subjects};
use super::run::RunSettings;
use super::window::EvalWindow;

#[derive(Debug)]
pub enum ReplayError {
    Load(LoadError),
    Database(sqlx::Error),
    Evaluate(EvaluateError),
    // The App or the Formula Version of the Evaluation is gone.
    Missing(&'static str),
}

impl std::fmt::Display for ReplayError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Load(error) => write!(f, "{error}"),
            Self::Database(error) => write!(f, "evaluation replay failed: {error}"),
            Self::Evaluate(error) => write!(f, "evaluation replay failed: {error}"),
            Self::Missing(what) => write!(f, "evaluation replay has no {what}"),
        }
    }
}

impl std::error::Error for ReplayError {}

impl From<LoadError> for ReplayError {
    fn from(error: LoadError) -> Self {
        Self::Load(error)
    }
}

impl From<sqlx::Error> for ReplayError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl From<EvaluateError> for ReplayError {
    fn from(error: EvaluateError) -> Self {
        Self::Evaluate(error)
    }
}

// An Evaluation replayed: every subject of the App and OS, evaluated again for `eval_date` under the Formula Version the
// stored Evaluation was made with, with the measurements each came from. The Evidence Pack of a Recommendation reads
// them, because the `evaluations` row keeps only whether each Gate passed, not what it observed. Read only: nothing is
// stored, and a replay under data that changed since the stored run can differ from it a little (a later Spend pull).
pub struct Replay {
    pub scope: ScopeContext,
    pub window: EvalWindow,
    pub monetization: String,
    pub subjects: Vec<EvaluatedSubject>,
}

pub async fn replay_scope(
    pool: &PgPool,
    app_id: Uuid,
    formula_version_id: &str,
    eval_date: NaiveDate,
    as_of: DateTime<Utc>,
    settings: &RunSettings,
) -> Result<Replay, ReplayError> {
    let mut connection = pool.acquire().await?;
    let app = load_apps(&mut connection, Some(&[app_id]))
        .await?
        .into_iter()
        .next()
        .ok_or(ReplayError::Missing("App"))?;
    let formula = load_formula_by_id(&mut connection, formula_version_id)
        .await?
        .ok_or(ReplayError::Missing("Formula Version"))?;
    let mut window = EvalWindow::new(eval_date, app.cohort_age);
    window.window_days = settings.window_days;
    window.lookback_days = settings.lookback_days;
    window.revision_days = settings.revision_window_days;
    let subjects = load_subjects(&mut connection, &app, &window).await?;
    let accounts = load_account_trust(&mut connection, &subjects, &window, as_of).await?;
    let previous_labels = load_previous_labels(&mut connection, &app, eval_date).await?;
    let scope = ScopeContext {
        app_id: app.app_id.clone(),
        os: app.os,
        subscription: app.monetization == "sub",
        formula_version_id: formula.id,
        weights: formula.weights,
        thresholds: formula.thresholds,
    };
    let evaluated = evaluate_scope_measured(&ScopeInput {
        scope: &scope,
        cohort_age: app.cohort_age,
        window,
        as_of,
        sla: settings.sla,
        subjects,
        accounts,
        previous_labels,
    })?;
    Ok(Replay {
        scope,
        window,
        monetization: app.monetization,
        subjects: evaluated,
    })
}
