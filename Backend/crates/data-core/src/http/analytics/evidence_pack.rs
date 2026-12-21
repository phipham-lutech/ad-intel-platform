use axum::Json;
use axum::extract::State;
use chrono::{DateTime, NaiveDate, Utc};
use contracts::common_v1;
use contracts::evidence_pack_v1::EvidencePack;
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::FromRow;
use sqlx::types::Uuid;

use super::AnalyticsState;
use super::error::ApiError;
use super::input::{Body, Scope, parse_uuid};
use super::output::plain;
use crate::eval::job::{EvaluatedSubject, Replay, ReplayError, RunSettings, replay_scope};
use crate::eval::label::GateInputs;
use crate::eval::score::Component;
use crate::http::evidence::{EvidenceRequest, build_pack};
use crate::metrics::{Derived, Reading};

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvidencePackQuery {
    pub evaluation_id: common_v1::Uuid,
    pub app_ids: Vec<common_v1::Uuid>,
}

#[derive(FromRow)]
struct StoredEvaluation {
    level: String,
    subject_id: String,
    app_id: Uuid,
    os: String,
    platform_code: String,
    cohort_age: String,
    formula_version_id: String,
    eval_date: NaiveDate,
    created_at: DateTime<Utc>,
    platform_only: bool,
    score: Option<Decimal>,
    component_scores: Value,
    data_trust: Option<Decimal>,
}

// POST /internal/analytics/evidence-pack: the Evidence Pack of one stored Evaluation (spec 12), the only thing the model
// reads for a Recommendation. The `evaluations` row keeps whether each Gate passed but not what it observed, so the
// Evaluation of the App and OS is replayed for its date under the Formula Version it was made with (read only), and
// the pack is built from those measurements. The numbers are worked out here and only relayed by api (ADR 0001).
pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<EvidencePackQuery>,
) -> Result<Json<EvidencePack>, ApiError> {
    let scope = Scope::new(&query.app_ids, None, None)?;
    let evaluation_id = parse_uuid(&query.evaluation_id, "evaluation_id")?;
    if scope.is_empty() {
        return Err(ApiError::NotFound);
    }
    let stored: StoredEvaluation = sqlx::query_as(
        "SELECT level, subject_id::text, app_id, os, platform_code, cohort_age, formula_version_id::text, eval_date, \
                created_at, platform_only, score, component_scores, data_trust \
         FROM evaluations WHERE id = $1 AND app_id = ANY($2)",
    )
    .bind(evaluation_id)
    .bind(&scope.app_ids)
    .fetch_optional(&state.pool)
    .await?
    .ok_or(ApiError::NotFound)?;

    let settings = RunSettings {
        lookback_days: state.lookback_days,
        ..RunSettings::default()
    };
    let replay = replay_scope(
        &state.pool,
        stored.app_id,
        &stored.formula_version_id,
        stored.eval_date,
        stored.created_at,
        &settings,
    )
    .await
    .map_err(replay_failure)?;
    let subject = replay
        .subjects
        .iter()
        .find(|item| {
            let subject = &item.record.subject;
            subject.level.as_str() == stored.level
                && subject.subject_id == stored.subject_id
                && subject.platform_code == stored.platform_code
        })
        .ok_or_else(|| {
            tracing::error!(%evaluation_id, "replayed scope has no subject of the stored evaluation");
            ApiError::Internal
        })?;

    let request = request_json(evaluation_id, &stored, &replay, subject);
    let request = contracts::runtime::from_value_located::<EvidenceRequest>(request).map_err(ApiError::contract)?;
    let pack = build_pack(&request).map_err(ApiError::contract)?;
    Ok(Json(pack))
}

fn replay_failure(error: ReplayError) -> ApiError {
    match error {
        ReplayError::Database(error) => ApiError::from(error),
        other => {
            tracing::error!(%other, "evidence pack replay failed");
            ApiError::Internal
        }
    }
}

fn decimal(value: Decimal) -> Value {
    Value::String(plain(value))
}

fn derived(value: Derived) -> Value {
    value.value().map_or(Value::Null, decimal)
}

fn reading(value: Reading) -> Value {
    match value {
        Reading::Known(known) => decimal(known),
        Reading::Pending => Value::Null,
    }
}

fn percent_of(value: Derived) -> Value {
    value.value().map_or(Value::Null, |ratio| decimal(ratio * PERCENT))
}

fn metric(name: &str, unit: &str, value: Value, age: Option<&str>, daily: Vec<Value>) -> Value {
    json!({ "metric": name, "unit": unit, "value": value, "cohort_age": age, "daily": daily })
}

fn component(stored: &StoredEvaluation, key: &str) -> Value {
    match stored.component_scores.get(key) {
        Some(Value::String(text)) => text
            .parse::<Decimal>()
            .map_or(Value::Null, |value| decimal(value.round_dp(2))),
        Some(Value::Number(number)) => number
            .to_string()
            .parse::<Decimal>()
            .map_or(Value::Null, |value| decimal(value.round_dp(2))),
        _ => Value::Null,
    }
}

fn metrics_json(stored: &StoredEvaluation, evaluated: &EvaluatedSubject) -> Vec<Value> {
    let measured = &evaluated.measured;
    let gates: &GateInputs = &evaluated.gate_inputs;
    let age = Some(stored.cohort_age.as_str());
    let roas_daily = measured.daily.iter().map(|day| percent_of(day.roas)).collect();
    let ipm_daily = measured.daily.iter().map(|day| derived(day.ipm)).collect();
    let attributed = if stored.platform_only {
        Value::Null
    } else {
        reading(gates.installs)
    };
    let mut metrics = vec![
        metric(
            "score",
            "score",
            stored.score.map_or(Value::Null, |score| decimal(score.round_dp(2))),
            None,
            vec![],
        ),
        metric("spend_usd", "usd", reading(gates.spend_usd), None, vec![]),
        metric("attributed_installs", "count", attributed, None, vec![]),
        metric(
            "roas_all",
            "percent",
            percent_of(measured.metrics.roas),
            age,
            roas_daily,
        ),
        metric("cpi", "usd", derived(measured.metrics.cpi), None, vec![]),
        metric("ipm", "ratio", derived(measured.metrics.ipm), None, ipm_daily),
        metric("retention", "percent", derived(measured.metrics.retention), age, vec![]),
        metric(
            "platform_cpi",
            "usd",
            derived(measured.metrics.platform_cpi),
            None,
            vec![],
        ),
        metric("link_ctr", "percent", derived(measured.metrics.link_ctr), None, vec![]),
        metric("ct_cvr", "percent", derived(measured.metrics.ct_cvr), None, vec![]),
        metric(
            "hook_rate",
            "percent",
            derived(measured.metrics.hook_rate),
            None,
            vec![],
        ),
        metric(
            "data_trust",
            "percent",
            stored
                .data_trust
                .map_or(Value::Null, |trust| decimal(trust.round_dp(2))),
            None,
            vec![],
        ),
        metric("coverage", "percent", derived(gates.coverage), None, vec![]),
        metric(
            "good_time_ratio",
            "percent",
            derived(gates.good_time_ratio),
            None,
            vec![],
        ),
        metric(
            "active_days",
            "days",
            decimal(Decimal::from(gates.active_days)),
            None,
            vec![],
        ),
    ];
    for part in Component::ALL {
        let key = part.key();
        metrics.push(metric(
            &format!("s_{key}"),
            "score",
            component(stored, key),
            None,
            vec![],
        ));
    }
    metrics
}

fn request_json(
    evaluation_id: Uuid,
    stored: &StoredEvaluation,
    replay: &Replay,
    evaluated: &EvaluatedSubject,
) -> Value {
    let gates = &evaluated.gate_inputs;
    json!({
        "evaluation_id": evaluation_id.to_string(),
        "formula_version_id": stored.formula_version_id,
        "generated_at": stored.created_at.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        "subject": {
            "level": stored.level,
            "subject_id": stored.subject_id,
            "app_id": stored.app_id.to_string(),
            "os": stored.os,
            "platform_code": stored.platform_code,
            "cohort_age": stored.cohort_age,
            "eval_date": stored.eval_date.to_string(),
            "platform_only": stored.platform_only,
        },
        "window": {
            "from": replay.window.window_start().to_string(),
            "to": replay.window.window_end().to_string(),
        },
        "monetization": replay.monetization,
        "thresholds": replay.scope.thresholds,
        "gate_inputs": {
            "active_days": gates.active_days,
            "spend_usd": reading(gates.spend_usd),
            "installs": reading(gates.installs),
            "coverage": derived(gates.coverage),
            // The stored Data Trust is the one the Label was decided on; a replay measures freshness against the
            // Evaluation's creation time, which can sit a little after the event the run was made for.
            "data_trust": stored.data_trust.map_or(Value::Null, |trust| decimal(trust.round_dp(2))),
            "has_pending": gates.has_pending,
            "good_time_ratio": derived(gates.good_time_ratio),
        },
        "metrics": metrics_json(stored, evaluated),
        "insights": [],
    })
}
