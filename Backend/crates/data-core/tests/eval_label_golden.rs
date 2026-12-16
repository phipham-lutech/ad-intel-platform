use std::fs;
use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

use data_core::eval::label::{
    DailyPoint, Gate, GateInputs, GateThresholds, Label, LabelDecision, LabelInputs, LabelRule, LabelSubject,
    decide_label, good_time_ratio,
};
use data_core::eval::score::{
    CohortAge, Level, Os, PeerGroupKey, SubjectInputs, SubjectMetrics, Weights, score_subjects,
};
use data_core::eval::trust::{SlaConfig, Tier, TrustInputs, data_trust};
use data_core::metrics::{Derived, Reading};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::types::chrono::NaiveDate;

fn d(text: &str) -> Decimal {
    text.parse().unwrap()
}

fn v(text: &str) -> Derived {
    Derived::Value(d(text))
}

fn k(text: &str) -> Reading {
    Reading::Known(d(text))
}

fn fixture(path: &str) -> Value {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/fixtures");
    let text =
        fs::read_to_string(root.join(path)).unwrap_or_else(|error| panic!("cannot read fixture {path}: {error}"));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("fixture {path} is not JSON: {error}"))
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_else(|| panic!("fixture has no string {key}"))
}

fn decimal_of(value: &Value, key: &str) -> Decimal {
    d(text(value, key))
}

fn label_of(value: &Value) -> Option<Label> {
    value.as_str().map(|name| Label::from_str(name).unwrap())
}

fn android_thresholds(formula: &Value) -> GateThresholds {
    let defaults = GateThresholds::spec_default(Os::Android, false);
    GateThresholds::from_json(&formula["thresholds"], Os::Android, &defaults).unwrap()
}

fn gate_inputs(source: &Value) -> GateInputs {
    GateInputs {
        active_days: source["active_days"].as_u64().unwrap().try_into().unwrap(),
        spend_usd: Reading::Known(decimal_of(source, "spend_usd")),
        installs: Reading::Known(Decimal::from(source["installs"].as_u64().unwrap())),
        coverage: Derived::Value(decimal_of(source, "coverage")),
        data_trust: Derived::Value(decimal_of(source, "data_trust")),
        has_pending: source["has_pending"].as_bool().unwrap(),
        good_time_ratio: Derived::Value(decimal_of(source, "good_time_ratio")),
    }
}

fn daily_points(series: &Value) -> Vec<DailyPoint> {
    series
        .as_array()
        .unwrap()
        .iter()
        .map(|day| DailyPoint {
            roas: Derived::Value(decimal_of(day, "roas_d7")),
            ipm: Derived::None,
            spend_usd: Reading::Known(decimal_of(day, "spend_usd")),
        })
        .collect()
}

fn gates_json(decision: &LabelDecision) -> Value {
    decision.gates.to_json()
}

fn subject() -> LabelSubject {
    LabelSubject {
        level: Level::Campaign,
        subject_id: "campaign-1".to_string(),
        app_id: "app-1".to_string(),
        os: Os::Android,
        platform_code: "meta".to_string(),
    }
}

fn eval_date(day: &str) -> NaiveDate {
    NaiveDate::parse_from_str(day, "%Y-%m-%d").unwrap()
}

#[test]
fn golden_fatigued_three_days_walks_winner_to_fatigued_and_stays() {
    for step in 1..=3 {
        let input = |file: &str| fixture(&format!("fatigued-three-days/input/step-{step}/{file}"));
        let expected = |file: &str| fixture(&format!("fatigued-three-days/expected/step-{step}/{file}"));
        let evaluation = input("evaluation_inputs.json");
        let formula = input("formula_version.json");
        let points = daily_points(&input("daily_series.json"));
        let wanted = &expected("evaluations.json")[0];
        let subject_input = &evaluation["subjects"][0];

        let gates = gate_inputs(&subject_input["gate_inputs"]);
        let decision = decide_label(
            &android_thresholds(&formula),
            &LabelInputs {
                previous: label_of(&subject_input["previous_label"]),
                cohort_age: CohortAge::D7,
                platform_only: evaluation["platform_only"].as_bool().unwrap(),
                peer_size: evaluation["peer_size"].as_u64().unwrap().try_into().unwrap(),
                score: Some(decimal_of(subject_input, "score")),
                gates: &gates,
                daily: &points,
            },
        );

        assert_eq!(gates_json(&decision), wanted["gates"], "step {step} gates");
        assert_eq!(
            decision.label.as_str(),
            text(wanted, "label"),
            "step {step} label ({:?})",
            decision.rule
        );

        let history = expected("label_history.json");
        let wanted_history = history.as_array().unwrap();
        let row = decision.history_row(&subject(), eval_date(text(wanted, "eval_date")));
        match (row, wanted_history.first()) {
            (None, None) => {}
            (Some(row), Some(wanted_row)) => {
                assert_eq!(
                    label_of(&wanted_row["from_label"]),
                    row.from_label,
                    "step {step} from_label"
                );
                assert_eq!(
                    Some(row.to_label),
                    label_of(&wanted_row["to_label"]),
                    "step {step} to_label"
                );
                assert_eq!(
                    row.changed_on,
                    eval_date(text(wanted_row, "changed_on")),
                    "step {step} changed_on"
                );
                assert_eq!(row.reason, wanted_row["reason"], "step {step} reason");
            }
            (row, wanted_row) => panic!("step {step}: history row {row:?} but fixture has {wanted_row:?}"),
        }
    }
}

fn run_evaluation_case(case: &str, input_dir: &str, expected_dir: &str) {
    let input = |file: &str| fixture(&format!("{case}/input/{input_dir}{file}"));
    let evaluation = input("evaluation_inputs.json");
    let formula = input("formula_version.json");
    let expected = fixture(&format!("{case}/expected/{expected_dir}evaluations.json"));
    let thresholds = android_thresholds(&formula);

    for (subject_input, wanted) in evaluation["subjects"]
        .as_array()
        .unwrap()
        .iter()
        .zip(expected.as_array().unwrap())
    {
        let gates = gate_inputs(&subject_input["gate_inputs"]);
        let score = wanted["score"].as_str().map(d);
        let decision = decide_label(
            &thresholds,
            &LabelInputs {
                previous: label_of(&subject_input["previous_label"]),
                cohort_age: CohortAge::D7,
                platform_only: evaluation["platform_only"].as_bool().unwrap(),
                peer_size: evaluation["peer_size"].as_u64().unwrap().try_into().unwrap(),
                score,
                gates: &gates,
                daily: &[],
            },
        );
        let who = format!(
            "{case} {input_dir}{} ({:?})",
            text(wanted, "subject_external_id"),
            decision.rule
        );

        assert_eq!(gates_json(&decision), wanted["gates"], "{who} gates");
        assert_eq!(decision.label.as_str(), text(wanted, "label"), "{who} label");
    }
}

#[test]
fn golden_peer_group_under_5_is_learning_even_when_every_gate_passes() {
    run_evaluation_case("peer-group-under-5", "step-1/", "step-1/");
}

#[test]
fn golden_peer_group_of_5_labels_follow_gates_and_score() {
    run_evaluation_case("peer-group-under-5", "step-2/", "step-2/");
}

#[test]
fn golden_platform_only_creatives_are_capped_at_candidate() {
    run_evaluation_case("creative-platform-only", "", "");
}

fn passing_gates() -> GateInputs {
    GateInputs {
        active_days: 12,
        spend_usd: k("6200"),
        installs: k("800"),
        coverage: v("97"),
        data_trust: v("90"),
        has_pending: false,
        good_time_ratio: v("80"),
    }
}

fn roas_series(values: &[&str]) -> Vec<DailyPoint> {
    values
        .iter()
        .enumerate()
        .map(|(day, roas)| DailyPoint {
            roas: v(roas),
            ipm: Derived::None,
            spend_usd: Reading::Known(Decimal::from(500 + 20 * day)),
        })
        .collect()
}

fn decide(
    previous: Option<Label>,
    platform_only: bool,
    score: &str,
    gates: &GateInputs,
    daily: &[DailyPoint],
) -> LabelDecision {
    decide_label(
        &GateThresholds::spec_default(Os::Android, false),
        &LabelInputs {
            previous,
            cohort_age: CohortAge::D7,
            platform_only,
            peer_size: 24,
            score: Some(d(score)),
            gates,
            daily,
        },
    )
}

#[test]
fn fatigued_that_passes_all_five_gates_with_three_non_negative_accelerations_is_winner_again() {
    // velocity 0.10, 0.12, 0.14, 0.16: acceleration 0.02 on each of the last three days
    let rising = roas_series(&["1.00", "1.10", "1.22", "1.36", "1.52"]);

    let decision = decide(Some(Label::Fatigued), false, "76", &passing_gates(), &rising);

    assert_eq!(decision.label, Label::Winner);
    assert_eq!(decision.rule, LabelRule::FatiguedRecovered);
    let row = decision.history_row(&subject(), eval_date("2026-12-12")).unwrap();
    assert_eq!(row.from_label, Some(Label::Fatigued));
    assert_eq!(row.to_label, Label::Winner);
}

#[test]
fn zero_acceleration_counts_as_not_negative() {
    let steady = roas_series(&["1.00", "1.10", "1.20", "1.30", "1.40"]);

    let decision = decide(Some(Label::Fatigued), false, "76", &passing_gates(), &steady);

    assert_eq!(decision.label, Label::Winner);
}

#[test]
fn fatigued_stays_fatigued_while_one_gate_fails_or_acceleration_is_still_negative() {
    let rising = roas_series(&["1.00", "1.10", "1.22", "1.36", "1.52"]);
    let falling = roas_series(&["1.00", "1.10", "1.20", "1.28", "1.34"]);
    let untrusted = GateInputs {
        data_trust: v("70"),
        ..passing_gates()
    };

    let blocked_by_gate = decide(Some(Label::Fatigued), false, "76", &untrusted, &rising);
    let blocked_by_trend = decide(Some(Label::Fatigued), false, "76", &passing_gates(), &falling);

    assert_eq!(blocked_by_gate.label, Label::Fatigued);
    assert_eq!(blocked_by_trend.label, Label::Fatigued);
    assert!(
        blocked_by_gate
            .history_row(&subject(), eval_date("2026-12-12"))
            .is_none()
    );
}

#[test]
fn fatigued_with_a_score_below_good_score_becomes_underperform() {
    let falling = roas_series(&["1.00", "1.10", "1.20", "1.28", "1.34"]);

    let decision = decide(Some(Label::Fatigued), false, "69.99", &passing_gates(), &falling);

    assert_eq!(decision.label, Label::Underperform);
    assert_eq!(decision.rule, LabelRule::FatiguedUnderperform);
}

#[test]
fn creative_without_cohort_data_is_never_winner() {
    let rising = roas_series(&["1.00", "1.10", "1.22", "1.36", "1.52"]);
    let previous_labels = [
        None,
        Some(Label::Learning),
        Some(Label::Candidate),
        Some(Label::Winner),
        Some(Label::Underperform),
        Some(Label::Fatigued),
    ];

    for previous in previous_labels {
        for score in ["0", "40", "69.99", "70", "99", "100"] {
            let decision = decide(previous, true, score, &passing_gates(), &rising);

            assert!(
                !matches!(decision.label, Label::Winner | Label::Fatigued),
                "platform-only {previous:?} with score {score} got {:?}",
                decision.label
            );
        }
    }
    let best = decide(None, true, "100", &passing_gates(), &[]);
    assert_eq!(best.label, Label::Candidate);
    assert_eq!(best.rule, LabelRule::PlatformOnlyCap);
}

#[test]
fn every_label_change_records_the_gates_that_failed() {
    let failing = |gates: GateInputs| decide(None, false, "80", &gates, &[]);
    let cases = [
        (
            GateInputs {
                active_days: 3,
                ..passing_gates()
            },
            Label::Learning,
            vec!["g1_days"],
        ),
        (
            GateInputs {
                spend_usd: k("100"),
                installs: k("10"),
                ..passing_gates()
            },
            Label::Learning,
            vec!["g2_spend", "g3_installs"],
        ),
        (
            GateInputs {
                data_trust: v("70"),
                good_time_ratio: v("10"),
                ..passing_gates()
            },
            Label::Candidate,
            vec!["g4_trust", "g5_stability"],
        ),
        (
            GateInputs {
                has_pending: true,
                ..passing_gates()
            },
            Label::Candidate,
            vec!["g4_trust"],
        ),
    ];

    for (gates, label, failed) in cases {
        let decision = failing(gates);
        let row = decision.history_row(&subject(), eval_date("2026-12-12")).unwrap();

        assert_eq!(row.from_label, None);
        assert_eq!(row.to_label, label);
        assert_eq!(row.reason["failed_gates"], json!(failed));
    }
}

#[test]
fn changing_from_winner_to_candidate_names_the_failed_gate() {
    let gates = GateInputs {
        coverage: v("85"),
        ..passing_gates()
    };

    let decision = decide(Some(Label::Winner), false, "80", &gates, &[]);

    assert_eq!(decision.label, Label::Candidate);
    let row = decision.history_row(&subject(), eval_date("2026-12-12")).unwrap();
    assert_eq!(row.from_label, Some(Label::Winner));
    assert_eq!(row.reason["rule"], "good_score");
    assert_eq!(row.reason["failed_gates"], json!(["g4_trust"]));
    assert!(decision.gates.failed().contains(&Gate::Trust));
}

#[test]
fn thresholds_come_from_the_formula_version() {
    let strict = GateThresholds::from_json(
        &json!({"winner_min_installs": 900, "winner_min_spend_usd": "7000", "good_score": "90"}),
        Os::Android,
        &GateThresholds::spec_default(Os::Android, false),
    )
    .unwrap();
    let input = LabelInputs {
        previous: None,
        cohort_age: CohortAge::D7,
        platform_only: false,
        peer_size: 24,
        score: Some(d("80")),
        gates: &passing_gates(),
        daily: &[],
    };

    let lenient = decide_label(&GateThresholds::spec_default(Os::Android, false), &input);
    let strict = decide_label(&strict, &input);

    assert_eq!(lenient.label, Label::Winner);
    assert_eq!(strict.label, Label::Learning);
    assert_eq!(strict.reason["failed_gates"], json!(["g2_spend", "g3_installs"]));
}

#[test]
fn a_missing_score_never_gets_past_learning() {
    let decision = decide_label(
        &GateThresholds::spec_default(Os::Android, false),
        &LabelInputs {
            previous: Some(Label::Winner),
            cohort_age: CohortAge::D7,
            platform_only: false,
            peer_size: 24,
            score: None,
            gates: &passing_gates(),
            daily: &[],
        },
    );

    assert_eq!(decision.label, Label::Learning);
    assert_eq!(decision.rule, LabelRule::ScoreUnavailable);
}

#[test]
fn score_trust_and_label_compose_for_a_peer_group() {
    let key = PeerGroupKey {
        app_id: "app-1".to_string(),
        os: Os::Android,
        platform_code: "meta".to_string(),
        cohort_age: CohortAge::D7,
        level: Level::Campaign,
    };
    let trust = data_trust(
        &TrustInputs {
            ok_hours: 24,
            expected_hours: 24,
            tier: Tier::Stabilization,
            last_sync_age: Duration::from_secs(3_600),
            spend_window_usd: d("2000"),
            revisions: Vec::new(),
        },
        &SlaConfig::DEFAULT,
    );
    let subjects: Vec<SubjectInputs> = (0..5)
        .map(|index| SubjectInputs {
            subject_id: format!("campaign-{index}"),
            key: key.clone(),
            platform_only: false,
            metrics: SubjectMetrics {
                roas: Derived::Value(Decimal::from(index + 1)),
                cpi: Derived::Value(Decimal::from(5 - index)),
                ipm: Derived::Value(Decimal::from(10 * (index + 1))),
                retention: Derived::Value(Decimal::from(index + 1)),
                stability: v("90"),
                data_trust: trust.score,
                ..SubjectMetrics::EMPTY
            },
        })
        .collect();
    let outcomes = score_subjects(&Weights::spec_default(), &subjects);
    let thresholds = GateThresholds::spec_default(Os::Android, false);

    let decisions: Vec<(Option<Decimal>, Label)> = outcomes
        .iter()
        .map(|outcome| {
            // every day of the window scored what the subject scores today
            let daily_scores = vec![outcome.score; 10];
            let gates = GateInputs {
                active_days: 10,
                spend_usd: k("5000"),
                installs: k("900"),
                good_time_ratio: good_time_ratio(&daily_scores, thresholds.good_score),
                ..passing_gates()
            }
            .with_trust(&trust);
            let decision = decide_label(
                &thresholds,
                &LabelInputs {
                    previous: None,
                    cohort_age: outcome.peer_group_key.cohort_age,
                    platform_only: outcome.platform_only,
                    peer_size: outcome.peer_size,
                    score: outcome.score,
                    gates: &gates,
                    daily: &[],
                },
            );
            (outcome.score, decision.label)
        })
        .collect();

    // percentiles 0, 25, 50, 75, 100 on rev, acq, conv and ret; every peer has stability 90 and the same Data Trust,
    // so both rank 50: Score = 0.8 x percentile + 0.1 x 50 + 0.1 x 50
    let scores: Vec<Option<Decimal>> = decisions.iter().map(|(score, _)| *score).collect();
    assert_eq!(
        scores,
        ["10", "30", "50", "70", "90"].map(|score| Some(d(score))).to_vec()
    );
    // the two best subjects have only Good Days and pass every gate; the others never reach a Good Day
    let labels: Vec<Label> = decisions.iter().map(|(_, label)| *label).collect();
    assert_eq!(
        labels,
        vec![
            Label::Underperform,
            Label::Underperform,
            Label::Underperform,
            Label::Winner,
            Label::Winner
        ]
    );
}
