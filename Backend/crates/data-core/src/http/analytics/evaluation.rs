use std::collections::HashMap;
use std::str::FromStr;

use chrono::NaiveDate;
use contracts::common_v1;
use rust_decimal::Decimal;
use serde_json::Value;
use sqlx::types::Uuid;
use sqlx::{FromRow, PgPool};

use super::error::ApiError;
use super::output;
use crate::eval::label::Gate;

#[derive(Debug, Clone, FromRow)]
pub struct EvaluationRow {
    pub id: Uuid,
    pub subject_id: Uuid,
    pub app_id: Uuid,
    pub os: String,
    pub platform_code: String,
    pub eval_date: NaiveDate,
    pub cohort_age: String,
    pub formula_version_id: Uuid,
    pub peer_size: i32,
    pub component_scores: Value,
    pub score: Option<Decimal>,
    pub opportunity: Option<Decimal>,
    pub gates: Value,
    pub label: String,
    pub data_trust: Option<Decimal>,
    pub platform_only: bool,
}

// What the stored Evaluation says, nothing recomputed: the Evaluation job of EVA-004 owns Score, Label and Gates.
impl EvaluationRow {
    pub fn label(&self) -> Option<common_v1::Label> {
        output::closed(&self.label)
    }

    pub fn score(&self) -> Option<common_v1::Percent> {
        output::percent(self.score)
    }

    pub fn opportunity(&self) -> Option<common_v1::Percent> {
        output::percent(self.opportunity)
    }

    pub fn data_trust(&self) -> Option<common_v1::Percent> {
        output::percent(self.data_trust)
    }

    pub fn gate_passed(&self, gate: Gate) -> Option<bool> {
        self.gates.get(gate.key()).and_then(Value::as_bool)
    }

    pub fn gates(&self) -> common_v1::Gates {
        common_v1::Gates {
            g1_days: self.gate_passed(Gate::Days),
            g2_spend: self.gate_passed(Gate::Spend),
            g3_installs: self.gate_passed(Gate::Installs),
            g4_trust: self.gate_passed(Gate::Trust),
            g5_stability: self.gate_passed(Gate::Stability),
        }
    }

    // The component percentile, stored under the component key ("rev") or its contract name ("s_rev"), as a JSON
    // number or a decimal string.
    pub fn component(&self, key: &str) -> Option<common_v1::Percent> {
        let entry = self
            .component_scores
            .get(key)
            .or_else(|| self.component_scores.get(format!("s_{key}")))?;
        let text = match entry {
            Value::Number(number) => number.to_string(),
            Value::String(text) => text.trim().to_owned(),
            _ => return None,
        };
        output::percent(Decimal::from_str(&text).ok())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct UnitKey {
    pub subject_id: Uuid,
    pub app_id: Uuid,
    pub os: String,
    pub platform_code: String,
}

pub fn no_gates() -> common_v1::Gates {
    common_v1::Gates {
        g1_days: None,
        g2_spend: None,
        g3_installs: None,
        g4_trust: None,
        g5_stability: None,
    }
}

// The newest Evaluation on or before `until` of each unit (subject, App, OS, Ad Platform). The unit is the Evaluation's
// own key, so a Creative that runs on two Ad Platforms has two answers. One index probe per unit: the Evaluation table
// grows by every subject every day, so scanning it for the whole scope would not scale.
pub async fn latest(
    pool: &PgPool,
    level: &'static str,
    units: &[UnitKey],
    until: NaiveDate,
) -> Result<Vec<EvaluationRow>, ApiError> {
    latest_with(pool, level, units, until, true).await
}

// A list shows no component percentiles, so it skips reading them: they are the biggest value of an Evaluation row.
pub async fn latest_for_list(
    pool: &PgPool,
    level: &'static str,
    units: &[UnitKey],
    until: NaiveDate,
) -> Result<Vec<EvaluationRow>, ApiError> {
    latest_with(pool, level, units, until, false).await
}

async fn latest_with(
    pool: &PgPool,
    level: &'static str,
    units: &[UnitKey],
    until: NaiveDate,
    components: bool,
) -> Result<Vec<EvaluationRow>, ApiError> {
    if units.is_empty() {
        return Ok(Vec::new());
    }
    let subjects: Vec<Uuid> = units.iter().map(|unit| unit.subject_id).collect();
    let apps: Vec<Uuid> = units.iter().map(|unit| unit.app_id).collect();
    let systems: Vec<&str> = units.iter().map(|unit| unit.os.as_str()).collect();
    let platforms: Vec<&str> = units.iter().map(|unit| unit.platform_code.as_str()).collect();
    let sql = format!(
        "SELECT e.id, e.subject_id, e.app_id, e.os, e.platform_code, e.eval_date, e.cohort_age, e.formula_version_id, \
                e.peer_size, {} AS component_scores, e.score, e.opportunity, e.gates, e.label, e.data_trust, \
                e.platform_only \
         FROM unnest($2::uuid[], $3::uuid[], $4::text[], $5::text[]) AS u (subject_id, app_id, os, platform_code) \
         CROSS JOIN LATERAL ( \
           SELECT * FROM evaluations x \
           WHERE x.level = $1 AND x.subject_id = u.subject_id AND x.app_id = u.app_id AND x.os = u.os \
             AND x.platform_code = u.platform_code AND x.eval_date <= $6 \
           ORDER BY x.eval_date DESC LIMIT 1) e",
        if components {
            "e.component_scores"
        } else {
            "'{}'::jsonb"
        }
    );
    Ok(sqlx::query_as(&sql)
        .bind(level)
        .bind(subjects)
        .bind(apps)
        .bind(systems)
        .bind(platforms)
        .bind(until)
        .fetch_all(pool)
        .await?)
}

pub fn by_unit(rows: Vec<EvaluationRow>) -> HashMap<UnitKey, EvaluationRow> {
    rows.into_iter()
        .map(|row| {
            let key = UnitKey {
                subject_id: row.subject_id,
                app_id: row.app_id,
                os: row.os.clone(),
                platform_code: row.platform_code.clone(),
            };
            (key, row)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn row(gates: Value, components: Value) -> EvaluationRow {
        EvaluationRow {
            id: Uuid::nil(),
            subject_id: Uuid::nil(),
            app_id: Uuid::nil(),
            os: "android".to_owned(),
            platform_code: "meta".to_owned(),
            eval_date: NaiveDate::from_ymd_opt(2026, 12, 12).unwrap(),
            cohort_age: "d7".to_owned(),
            formula_version_id: Uuid::nil(),
            peer_size: 9,
            component_scores: components,
            score: Some(Decimal::from(71)),
            opportunity: Some(Decimal::from(64)),
            gates,
            label: "winner".to_owned(),
            data_trust: Some(Decimal::from(88)),
            platform_only: false,
        }
    }

    #[test]
    fn gates_read_the_stored_booleans_and_leave_unknown_ones_null() {
        let stored = row(
            json!({"g1_days": true, "g2_spend": false, "g3_installs": "yes"}),
            json!({}),
        );
        let gates = stored.gates();
        assert_eq!(gates.g1_days, Some(true));
        assert_eq!(gates.g2_spend, Some(false));
        assert_eq!(gates.g3_installs, None);
        assert_eq!(gates.g4_trust, None);
    }

    #[test]
    fn components_read_numbers_and_strings_under_either_key() {
        let stored = row(
            json!({}),
            json!({"rev": 81.5, "s_acq": "64.25", "conv": null, "ret": "bad", "stab": 120}),
        );
        assert_eq!(stored.component("rev").unwrap().as_str(), "81.5");
        assert_eq!(stored.component("acq").unwrap().as_str(), "64.25");
        assert!(stored.component("conv").is_none());
        assert!(stored.component("ret").is_none());
        assert!(stored.component("stab").is_none());
        assert!(stored.component("trust").is_none());
    }

    #[test]
    fn a_label_the_contract_does_not_know_is_null() {
        let mut stored = row(json!({}), json!({}));
        assert!(stored.label().is_some());
        stored.label = "mature".to_owned();
        assert!(stored.label().is_none());
    }
}
