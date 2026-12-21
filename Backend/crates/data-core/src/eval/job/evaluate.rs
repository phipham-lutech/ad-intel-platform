use std::collections::BTreeMap;
use std::error::Error;
use std::fmt;

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde_json::{Map, Value};

use super::facts::{AccountTrustFacts, ScopeContext, SubjectFacts};
use super::hash::{HashParts, inputs_hash};
use super::measure::{Measured, measure};
use super::trust::trust_basis;
use super::window::EvalWindow;
use crate::eval::label::{
    GateInputs, GateThresholds, Label, LabelDecision, LabelInputs, LabelSubject, ThresholdsError, decide_label,
    good_time_ratio,
};
use crate::eval::opportunity::{headroom, opportunity};
use crate::eval::score::{
    CohortAge, Component, ComponentScores, Level, PeerGroupKey, SubjectInputs, Weights, WeightsError, score_subjects,
};
use crate::eval::trust::{SlaConfig, data_trust};
use crate::metrics::Reading;

const TRUST_DECIMALS: u32 = 2;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EvaluateError {
    Weights(WeightsError),
    Thresholds(ThresholdsError),
}

impl fmt::Display for EvaluateError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Weights(error) => write!(f, "formula version weights are invalid: {error}"),
            Self::Thresholds(error) => write!(f, "formula version thresholds are invalid: {error}"),
        }
    }
}

impl Error for EvaluateError {}

// Everything one run reads for one App and OS.
pub struct ScopeInput<'a> {
    pub scope: &'a ScopeContext,
    pub cohort_age: CohortAge,
    pub window: EvalWindow,
    pub as_of: DateTime<Utc>,
    pub sla: SlaConfig,
    pub subjects: Vec<SubjectFacts>,
    pub accounts: BTreeMap<String, AccountTrustFacts>,
    // The Label of each subject's latest Evaluation before the eval date.
    pub previous_labels: BTreeMap<SubjectKey, Label>,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct SubjectKey {
    pub level: Level,
    pub subject_id: String,
    pub platform_code: String,
}

// One row of `evaluations` and the label_history decision that goes with it.
#[derive(Debug, Clone, PartialEq)]
pub struct EvaluationRecord {
    pub eval_date: NaiveDate,
    pub subject: LabelSubject,
    pub cohort_age: CohortAge,
    pub formula_version_id: String,
    pub peer_group_key: String,
    pub peer_size: i32,
    pub component_scores: Value,
    pub score: Option<Decimal>,
    pub opportunity: Option<Decimal>,
    pub gates: Value,
    pub label: Label,
    pub data_trust: Option<Decimal>,
    pub platform_only: bool,
    pub inputs_hash: String,
    pub decision: LabelDecision,
}

// One evaluated subject with what it was measured from, for the Evidence Pack: the Gate inputs (Data Trust, Coverage and
// Good Time Ratio filled in) and the metrics and daily series of the window.
#[derive(Debug, Clone, PartialEq)]
pub struct EvaluatedSubject {
    pub record: EvaluationRecord,
    pub measured: Measured,
    pub gate_inputs: GateInputs,
}

// Evaluates every subject of one App and OS under its Formula Version: measure, Data Trust, Score within the Peer
// Group, Good Time Ratio, Gates, Label. Pure: no clock and no database, so the same input gives the same records.
pub fn evaluate_scope(input: &ScopeInput<'_>) -> Result<Vec<EvaluationRecord>, EvaluateError> {
    Ok(evaluate_scope_measured(input)?
        .into_iter()
        .map(|evaluated| evaluated.record)
        .collect())
}

// The same run as evaluate_scope, keeping the measurements each record came from.
pub fn evaluate_scope_measured(input: &ScopeInput<'_>) -> Result<Vec<EvaluatedSubject>, EvaluateError> {
    let weights = Weights::from_json(&input.scope.weights).map_err(EvaluateError::Weights)?;
    let defaults = GateThresholds::spec_default(input.scope.os, input.scope.subscription);
    let thresholds = GateThresholds::from_json(&input.scope.thresholds, input.scope.os, &defaults)
        .map_err(EvaluateError::Thresholds)?;

    let prepared: Vec<Prepared> = input.subjects.iter().map(|facts| prepare(input, facts)).collect();
    let scoring: Vec<SubjectInputs> = prepared.iter().map(|item| item.scoring.clone()).collect();
    let outcomes = score_subjects(&weights, &scoring);
    let keys: Vec<&PeerGroupKey> = scoring.iter().map(|subject| &subject.key).collect();
    let spends: Vec<Option<Decimal>> = prepared
        .iter()
        .map(|item| match item.measured.window_delivery.spend_usd {
            Reading::Known(spend) => Some(spend),
            Reading::Pending => None,
        })
        .collect();
    let headrooms = headroom(&keys, &spends);

    let records = prepared
        .into_iter()
        .zip(outcomes)
        .zip(headrooms)
        .map(|((item, outcome), headroom)| {
            let history: Vec<Option<Decimal>> = item
                .facts
                .past_scores
                .iter()
                .copied()
                .chain(std::iter::once(outcome.score))
                .collect();
            let mut gates = item.measured.gates.with_trust(&item.trust);
            gates.good_time_ratio = good_time_ratio(&history, thresholds.good_score);
            let subject = LabelSubject {
                level: item.facts.level,
                subject_id: item.facts.subject_id.clone(),
                app_id: input.scope.app_id.clone(),
                os: input.scope.os,
                platform_code: item.facts.platform_code.clone(),
            };
            let previous = input
                .previous_labels
                .get(&SubjectKey {
                    level: item.facts.level,
                    subject_id: item.facts.subject_id.clone(),
                    platform_code: item.facts.platform_code.clone(),
                })
                .copied();
            let decision = decide_label(
                &thresholds,
                &LabelInputs {
                    previous,
                    cohort_age: input.cohort_age,
                    platform_only: item.measured.platform_only,
                    peer_size: outcome.peer_size,
                    score: outcome.score,
                    gates: &gates,
                    daily: &item.measured.daily,
                },
            );
            let past_scores = &item.facts.past_scores;
            let hash = inputs_hash(&HashParts {
                formula_version_id: &input.scope.formula_version_id,
                weights: &input.scope.weights,
                thresholds: &input.scope.thresholds,
                key: &item.scoring.key,
                window: &input.window,
                measured: &item.measured,
                trust: &item.basis,
                past_scores,
                previous_label: previous,
            });
            let record = EvaluationRecord {
                eval_date: input.window.eval_date,
                subject,
                cohort_age: input.cohort_age,
                formula_version_id: input.scope.formula_version_id.clone(),
                peer_group_key: outcome.peer_group_key.to_string(),
                peer_size: i32::try_from(outcome.peer_size).unwrap_or(i32::MAX),
                component_scores: component_json(&outcome.components),
                score: outcome.score,
                opportunity: opportunity(
                    outcome.score,
                    headroom,
                    &item.measured.daily,
                    decision.label == Label::Fatigued,
                ),
                gates: decision.gates.to_json(),
                label: decision.label,
                data_trust: gates.data_trust.value().map(|trust| trust.round_dp(TRUST_DECIMALS)),
                platform_only: outcome.platform_only,
                inputs_hash: hash,
                decision,
            };
            EvaluatedSubject {
                record,
                measured: item.measured,
                gate_inputs: gates,
            }
        })
        .collect();
    Ok(records)
}

struct Prepared<'a> {
    facts: &'a SubjectFacts,
    measured: super::measure::Measured,
    basis: super::trust::TrustBasis,
    trust: crate::eval::trust::DataTrust,
    scoring: SubjectInputs,
}

fn prepare<'a>(input: &ScopeInput<'a>, facts: &'a SubjectFacts) -> Prepared<'a> {
    let mut measured = measure(facts, &input.window);
    let basis = trust_basis(facts, &input.accounts, input.window.eval_date, input.as_of);
    let trust = data_trust(&basis.inputs, &input.sla);
    measured.metrics.data_trust = trust.score;
    let scoring = SubjectInputs {
        subject_id: facts.subject_id.clone(),
        key: PeerGroupKey {
            app_id: input.scope.app_id.clone(),
            os: input.scope.os,
            platform_code: facts.platform_code.clone(),
            cohort_age: input.cohort_age,
            level: facts.level,
        },
        platform_only: measured.platform_only,
        metrics: measured.metrics,
    };
    Prepared {
        facts,
        measured,
        basis,
        trust,
        scoring,
    }
}

fn component_json(components: &ComponentScores) -> Value {
    let entries: Map<String, Value> = Component::ALL
        .into_iter()
        .map(|component| {
            let value = components
                .get(component)
                .map_or(Value::Null, |score| Value::String(score.normalize().to_string()));
            (component.key().to_owned(), value)
        })
        .collect();
    Value::Object(entries)
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;
    use serde_json::json;

    use super::*;
    use crate::eval::job::facts::{CohortDay, DeliveryDay};
    use crate::eval::score::Os;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn scope(formula: &str) -> ScopeContext {
        ScopeContext {
            app_id: "app-1".to_owned(),
            os: Os::Android,
            subscription: false,
            formula_version_id: formula.to_owned(),
            weights: json!({"rev": 0.35, "acq": 0.20, "conv": 0.15, "ret": 0.10, "stab": 0.10, "trust": 0.10}),
            thresholds: json!({}),
        }
    }

    fn window() -> EvalWindow {
        EvalWindow::new(day("2026-12-14"), CohortAge::D7)
    }

    // A Campaign whose revenue per day is `revenue`; the better the revenue, the better the ROAS.
    fn campaign(index: usize, revenue: &str, past: Vec<Option<Decimal>>) -> SubjectFacts {
        let dates = window().window_dates();
        SubjectFacts {
            level: Level::Campaign,
            subject_id: format!("campaign-{index}"),
            platform_code: "meta".to_owned(),
            ad_account_ids: vec!["account-1".to_owned()],
            delivery: dates
                .iter()
                .map(|date| DeliveryDay {
                    date: *date,
                    spend_usd: d("300"),
                    impressions: 100_000,
                    link_clicks: 2_000,
                    click_through_installs: Some(60),
                    view_through_installs: Some(5),
                    hook_views: Some(20_000),
                })
                .collect(),
            cohort: dates
                .iter()
                .map(|date| CohortDay {
                    install_date: *date,
                    attributed_installs: Some(50 + i64::try_from(index).unwrap()),
                    ad_rev: Some(d(revenue)),
                    iap_rev: None,
                    sub_rev: None,
                    counted_rev: Some(d(revenue)),
                    retained_users: None,
                })
                .collect(),
            past_scores: past,
        }
    }

    fn healthy_account() -> BTreeMap<String, AccountTrustFacts> {
        BTreeMap::from([(
            "account-1".to_owned(),
            AccountTrustFacts {
                ok_hours: 336,
                expected_hours: 336,
                last_synced_at: Some(Utc.with_ymd_and_hms(2026, 12, 14, 0, 20, 0).unwrap()),
                spend_window_usd: d("2100"),
                revisions: Vec::new(),
            },
        )])
    }

    fn input<'a>(scope: &'a ScopeContext, subjects: Vec<SubjectFacts>) -> ScopeInput<'a> {
        ScopeInput {
            scope,
            cohort_age: CohortAge::D7,
            window: window(),
            as_of: Utc.with_ymd_and_hms(2026, 12, 14, 0, 30, 0).unwrap(),
            sla: SlaConfig::DEFAULT,
            subjects,
            accounts: healthy_account(),
            previous_labels: BTreeMap::new(),
        }
    }

    fn five(past: &[Option<Decimal>]) -> Vec<SubjectFacts> {
        ["100", "200", "300", "400", "500"]
            .iter()
            .enumerate()
            .map(|(index, revenue)| campaign(index, revenue, past.to_vec()))
            .collect()
    }

    #[test]
    fn a_peer_group_of_five_is_scored_and_the_best_campaign_ranks_first() {
        let scope = scope("formula-1");

        let records = evaluate_scope(&input(&scope, five(&[]))).unwrap();

        assert_eq!(records.len(), 5);
        let scores: Vec<Decimal> = records.iter().map(|record| record.score.unwrap()).collect();
        assert!(scores.windows(2).all(|pair| pair[0] < pair[1]), "{scores:?}");
        assert_eq!(records[0].peer_size, 5);
        assert_eq!(records[0].peer_group_key, "app-1|android|meta|d7|campaign");
        assert_eq!(records[0].formula_version_id, "formula-1");
        assert_eq!(records[0].data_trust, Some(d("100")));
    }

    #[test]
    fn a_peer_group_below_five_has_no_score_and_stays_learning() {
        let scope = scope("formula-1");
        let mut subjects = five(&[]);
        subjects.truncate(4);

        let records = evaluate_scope(&input(&scope, subjects)).unwrap();

        assert!(records.iter().all(|record| record.score.is_none()));
        assert!(records.iter().all(|record| record.label == Label::Learning));
        assert!(records.iter().all(|record| record.peer_size == 4));
    }

    #[test]
    fn a_subject_with_enough_spend_installs_trust_and_good_days_becomes_a_winner() {
        let scope = scope("formula-1");
        let past = vec![Some(d("90")); 13];

        let records = evaluate_scope(&input(&scope, five(&past))).unwrap();

        let best = records.last().unwrap();
        assert_eq!(best.label, Label::Winner, "{best:?}");
        assert_eq!(best.gates["g5_stability"], json!(true));
        assert!(best.decision.changed());
        assert_eq!(best.decision.previous, None);
    }

    #[test]
    fn without_earlier_good_days_the_stability_gate_stops_a_winner() {
        let scope = scope("formula-1");

        let records = evaluate_scope(&input(&scope, five(&[Some(d("10")); 13]))).unwrap();

        let best = records.last().unwrap();
        assert_ne!(best.label, Label::Winner);
        assert_eq!(best.gates["g5_stability"], json!(false));
    }

    #[test]
    fn the_previous_label_comes_from_the_map() {
        let scope = scope("formula-1");
        let mut run = input(&scope, five(&[]));
        run.previous_labels.insert(
            SubjectKey {
                level: Level::Campaign,
                subject_id: "campaign-0".to_owned(),
                platform_code: "meta".to_owned(),
            },
            Label::Underperform,
        );

        let records = evaluate_scope(&run).unwrap();

        assert_eq!(records[0].decision.previous, Some(Label::Underperform));
    }

    #[test]
    fn the_same_inputs_give_the_same_hash_and_another_formula_gives_another() {
        let first = scope("formula-1");
        let again = evaluate_scope(&input(&first, five(&[]))).unwrap();
        let repeated = evaluate_scope(&input(&first, five(&[]))).unwrap();
        let other = scope("formula-2");
        let changed = evaluate_scope(&input(&other, five(&[]))).unwrap();

        assert_eq!(again[0].inputs_hash.len(), 64);
        assert_eq!(again[0].inputs_hash, repeated[0].inputs_hash);
        assert_ne!(again[0].inputs_hash, changed[0].inputs_hash);
        assert_ne!(again[0].inputs_hash, again[1].inputs_hash);
    }

    #[test]
    fn the_hash_covers_the_previous_label_and_the_instant_of_the_run() {
        let scope = scope("formula-1");
        let base = evaluate_scope(&input(&scope, five(&[]))).unwrap();
        let mut labelled = input(&scope, five(&[]));
        labelled.previous_labels.insert(
            SubjectKey {
                level: Level::Campaign,
                subject_id: "campaign-0".to_owned(),
                platform_code: "meta".to_owned(),
            },
            Label::Winner,
        );
        let mut later = input(&scope, five(&[]));
        later.as_of = Utc.with_ymd_and_hms(2026, 12, 14, 9, 30, 0).unwrap();

        let with_label = evaluate_scope(&labelled).unwrap();
        let run_later = evaluate_scope(&later).unwrap();

        assert_ne!(base[0].inputs_hash, with_label[0].inputs_hash);
        assert_eq!(base[1].inputs_hash, with_label[1].inputs_hash);
        assert_ne!(base[0].inputs_hash, run_later[0].inputs_hash);
    }

    #[test]
    fn a_changed_threshold_changes_the_hash_and_the_gates() {
        let first = scope("formula-1");
        let mut strict = scope("formula-1");
        strict.thresholds = json!({"winner_min_spend_usd": 100_000});

        let loose = evaluate_scope(&input(&first, five(&[Some(d("90")); 13]))).unwrap();
        let tight = evaluate_scope(&input(&strict, five(&[Some(d("90")); 13]))).unwrap();

        assert_eq!(loose.last().unwrap().label, Label::Winner);
        assert_eq!(tight.last().unwrap().gates["g2_spend"], json!(false));
        assert_ne!(loose[0].inputs_hash, tight[0].inputs_hash);
    }

    #[test]
    fn a_creative_without_adjust_rows_is_platform_only_and_capped_at_candidate() {
        let scope = scope("formula-1");
        let past = vec![Some(d("90")); 13];
        let subjects: Vec<SubjectFacts> = (0..5)
            .map(|index| {
                let mut facts = campaign(index, "100", past.clone());
                facts.level = Level::Creative;
                facts.subject_id = format!("creative-{index}");
                facts.cohort.clear();
                facts.delivery.iter_mut().for_each(|row| {
                    row.click_through_installs = Some(40 + i64::try_from(index).unwrap() * 10);
                });
                facts
            })
            .collect();

        let records = evaluate_scope(&input(&scope, subjects)).unwrap();

        assert!(records.iter().all(|record| record.platform_only));
        assert!(
            records
                .iter()
                .all(|record| matches!(record.label, Label::Learning | Label::Candidate | Label::Underperform))
        );
        assert!(
            records.iter().any(|record| record.label == Label::Candidate),
            "{records:?}"
        );
        assert!(records.iter().all(|record| record.component_scores["rev"].is_null()));
    }

    #[test]
    fn a_bad_formula_is_an_error_not_a_guess() {
        let mut broken = scope("formula-1");
        broken.weights = json!({"rev": 1});

        assert!(matches!(
            evaluate_scope(&input(&broken, five(&[]))),
            Err(EvaluateError::Weights(_))
        ));
    }
}
