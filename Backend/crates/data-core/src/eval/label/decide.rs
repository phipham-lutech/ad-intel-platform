use rust_decimal::Decimal;
use serde_json::{Map, Value, json};
use sqlx::types::chrono::NaiveDate;

use super::gates::{GateInputs, GateResults, check_gates};
use super::history::{LabelHistoryRow, LabelSubject};
use super::kind::Label;
use super::thresholds::GateThresholds;
use super::trend::{WINDOW_DAYS, Window, acceleration_window, spend_not_decreasing};
use crate::eval::score::{CohortAge, MIN_PEER_SIZE};
use crate::metrics::{Derived, Reading};

// One day of the series the trend rules read, in the Cohort Age of the Evaluation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DailyPoint {
    pub roas: Derived,
    pub ipm: Derived,
    pub spend_usd: Reading,
}

// Everything the Label of one subject on one eval date depends on.
#[derive(Debug, Clone, Copy)]
pub struct LabelInputs<'a> {
    // The Label on the previous Evaluation; None for the first one.
    pub previous: Option<Label>,
    // The Cohort Age ROAS is read at; it only names the metric in a stored reason.
    pub cohort_age: CohortAge,
    // A Creative without Adjust data at creative level: the Label is at most candidate.
    pub platform_only: bool,
    pub peer_size: usize,
    // None when there is no Score (Peer Group too small, or a Component Score is missing).
    pub score: Option<Decimal>,
    pub gates: &'a GateInputs,
    // One entry per consecutive day, oldest first, ending on the eval date. A day without data must be present with
    // Derived::None (or Reading::Pending): a gap would shift the window.
    pub daily: &'a [DailyPoint],
}

// The branch of spec 7.5 that produced the Label; stored in label_history.reason.rule.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LabelRule {
    // Peer Group below 5: no Score, so at most learning.
    PeerGroupTooSmall,
    // Rule 1: winner whose Acceleration fell three days in a row while Spend did not.
    Fatigued,
    // Rule 2: fatigued that passes all five Gates and has not been falling for three days.
    FatiguedRecovered,
    // Rule 2: fatigued whose Score fell below good_score.
    FatiguedUnderperform,
    // Rule 2: nothing changed for a fatigued subject.
    FatiguedHold,
    // Rule 3: G1, G2 or G3 failed.
    InsufficientData,
    // No Score to rank by although the Gates of rule 3 pass.
    ScoreUnavailable,
    // Rule 4: all five Gates passed.
    AllGatesPassed,
    // Rule 4 on a platform-only Creative, capped at candidate.
    PlatformOnlyCap,
    // Rule 5: Score at or above good_score.
    GoodScore,
    // Rule 6: everything else.
    LowScore,
}

impl LabelRule {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::PeerGroupTooSmall => "peer_group_too_small",
            Self::Fatigued => "fatigued",
            Self::FatiguedRecovered => "fatigued_recovered",
            Self::FatiguedUnderperform => "fatigued_underperform",
            Self::FatiguedHold => "fatigued_hold",
            Self::InsufficientData => "insufficient_data",
            Self::ScoreUnavailable => "score_unavailable",
            Self::AllGatesPassed => "all_gates_passed",
            Self::PlatformOnlyCap => "platform_only_cap",
            Self::GoodScore => "good_score",
            Self::LowScore => "low_score",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct LabelDecision {
    pub previous: Option<Label>,
    pub label: Label,
    pub rule: LabelRule,
    // The five Gate results, stored in evaluations.gates whatever the Label is.
    pub gates: GateResults,
    // What label_history.reason holds if the Label changed: the rule, the failed Gates and the numbers it used.
    pub reason: Value,
}

impl LabelDecision {
    pub fn changed(&self) -> bool {
        self.previous != Some(self.label)
    }

    // The label_history row of this decision; None when the Label did not change, because history lists changes only.
    pub fn history_row(&self, subject: &LabelSubject, changed_on: NaiveDate) -> Option<LabelHistoryRow> {
        self.changed()
            .then(|| LabelHistoryRow::new(subject, self.previous, self.label, changed_on, self.reason.clone()))
    }
}

struct Outcome {
    label: Label,
    rule: LabelRule,
    detail: Map<String, Value>,
}

impl Outcome {
    fn new(label: Label, rule: LabelRule) -> Self {
        Self {
            label,
            rule,
            detail: Map::new(),
        }
    }

    fn with(mut self, key: &str, value: Value) -> Self {
        self.detail.insert(key.to_owned(), value);
        self
    }
}

// Assigns the Label by the order of spec 7.5, stopping at the first rule that holds:
//   1. winner yesterday and three falling Accelerations with Spend not down: fatigued;
//   2. fatigued yesterday: all five Gates and three non-negative Accelerations give winner, a Score below good_score
//      gives underperform, anything else keeps fatigued;
//   3. G1, G2 or G3 failed: learning;
//   4. all five Gates passed: winner;
//   5. Score at or above good_score: candidate;
//   6. underperform.
// A Peer Group below 5 has no Score and stays learning. A platform-only Creative skips rules 1 and 2 (it can be neither
// winner nor fatigued) and its rule 4 gives candidate.
pub fn decide_label(thresholds: &GateThresholds, input: &LabelInputs<'_>) -> LabelDecision {
    let gates = check_gates(thresholds, input.gates);
    let outcome = ladder(thresholds, input, &gates);
    let reason = reason_of(&outcome, &gates);
    LabelDecision {
        previous: input.previous,
        label: outcome.label,
        rule: outcome.rule,
        gates,
        reason,
    }
}

fn ladder(thresholds: &GateThresholds, input: &LabelInputs<'_>, gates: &GateResults) -> Outcome {
    if input.peer_size < MIN_PEER_SIZE {
        return Outcome::new(Label::Learning, LabelRule::PeerGroupTooSmall)
            .with("peer_size", json!(input.peer_size))
            .with("min_peer_size", json!(MIN_PEER_SIZE));
    }
    if !input.platform_only {
        match input.previous {
            Some(Label::Winner) => {
                if let Some(fatigue) = fatigue_signal(input) {
                    return fatigue;
                }
            }
            Some(Label::Fatigued) => return fatigued_step(thresholds, input, gates),
            _ => {}
        }
    }
    if !gates.enough_data() {
        return Outcome::new(Label::Learning, LabelRule::InsufficientData);
    }
    let Some(score) = input.score else {
        return Outcome::new(Label::Learning, LabelRule::ScoreUnavailable);
    };
    if gates.all_passed() {
        return if input.platform_only {
            Outcome::new(Label::Candidate, LabelRule::PlatformOnlyCap)
        } else {
            Outcome::new(Label::Winner, LabelRule::AllGatesPassed)
        };
    }
    let scored = |label, rule| {
        Outcome::new(label, rule)
            .with("score", number_text(score))
            .with("good_score", number_text(thresholds.good_score))
    };
    if score >= thresholds.good_score {
        scored(Label::Candidate, LabelRule::GoodScore)
    } else {
        scored(Label::Underperform, LabelRule::LowScore)
    }
}

// Rule 1. ROAS is checked before IPM, and names the metric when both fall.
fn fatigue_signal(input: &LabelInputs<'_>) -> Option<Outcome> {
    let roas: Vec<Derived> = input.daily.iter().map(|day| day.roas).collect();
    let ipm: Vec<Derived> = input.daily.iter().map(|day| day.ipm).collect();
    let metric = if acceleration_window(&roas) == Window::Negative {
        format!("roas_{}", input.cohort_age.as_str())
    } else if acceleration_window(&ipm) == Window::Negative {
        "ipm".to_owned()
    } else {
        return None;
    };
    let spend: Vec<Reading> = input.daily.iter().map(|day| day.spend_usd).collect();
    spend_not_decreasing(&spend).then(|| {
        Outcome::new(Label::Fatigued, LabelRule::Fatigued)
            .with("metric", json!(metric))
            .with("negative_acceleration_days", json!(WINDOW_DAYS))
            .with("spend_not_decreasing", json!(true))
    })
}

// Rule 2. Recovery needs ROAS Acceleration not negative for three days, and the same of IPM when there is an IPM
// series; a missing Score cannot push a fatigued subject down, it simply keeps it where it is.
fn fatigued_step(thresholds: &GateThresholds, input: &LabelInputs<'_>, gates: &GateResults) -> Outcome {
    let roas: Vec<Derived> = input.daily.iter().map(|day| day.roas).collect();
    let ipm: Vec<Derived> = input.daily.iter().map(|day| day.ipm).collect();
    let has_ipm = ipm.iter().any(|day| day.value().is_some());
    let recovering = acceleration_window(&roas) == Window::NonNegative
        && (!has_ipm || acceleration_window(&ipm) == Window::NonNegative);
    if gates.all_passed() && recovering {
        return Outcome::new(Label::Winner, LabelRule::FatiguedRecovered)
            .with("non_negative_acceleration_days", json!(WINDOW_DAYS));
    }
    match input.score {
        Some(score) if score < thresholds.good_score => {
            Outcome::new(Label::Underperform, LabelRule::FatiguedUnderperform)
                .with("score", number_text(score))
                .with("good_score", number_text(thresholds.good_score))
        }
        _ => Outcome::new(Label::Fatigued, LabelRule::FatiguedHold),
    }
}

fn reason_of(outcome: &Outcome, gates: &GateResults) -> Value {
    let mut reason = outcome.detail.clone();
    reason.insert("rule".to_owned(), json!(outcome.rule.as_str()));
    let failed: Vec<&str> = gates.failed().into_iter().map(|gate| gate.key()).collect();
    if !failed.is_empty() {
        reason.insert("failed_gates".to_owned(), json!(failed));
    }
    Value::Object(reason)
}

fn number_text(number: Decimal) -> Value {
    Value::String(number.normalize().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::eval::score::Os;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn thresholds() -> GateThresholds {
        GateThresholds::spec_default(Os::Android, false)
    }

    fn passing() -> GateInputs {
        GateInputs {
            active_days: 12,
            spend_usd: Reading::Known(d("6200")),
            installs: Reading::Known(d("800")),
            coverage: Derived::Value(d("97")),
            data_trust: Derived::Value(d("90")),
            has_pending: false,
            good_time_ratio: Derived::Value(d("80")),
        }
    }

    // One point per day; ROAS and IPM are given as text, "-" meaning no value, spend rises by 20 a day.
    fn days(roas: &[&str], ipm: &[&str]) -> Vec<DailyPoint> {
        let value = |text: &&str| match *text {
            "-" => Derived::None,
            number => Derived::Value(d(number)),
        };
        roas.iter()
            .zip(ipm)
            .enumerate()
            .map(|(day, (roas, ipm))| DailyPoint {
                roas: value(roas),
                ipm: value(ipm),
                spend_usd: Reading::Known(Decimal::from(500 + 20 * day)),
            })
            .collect()
    }

    const FALLING: [&str; 6] = ["1.00", "1.10", "1.22", "1.32", "1.40", "1.44"];
    const RISING: [&str; 5] = ["1.00", "1.10", "1.22", "1.36", "1.52"];
    const NO_IPM_6: [&str; 6] = ["-"; 6];
    const NO_IPM_5: [&str; 5] = ["-"; 5];

    fn run(previous: Option<Label>, score: Option<&str>, gates: &GateInputs, daily: &[DailyPoint]) -> LabelDecision {
        decide_label(
            &thresholds(),
            &LabelInputs {
                previous,
                cohort_age: CohortAge::D7,
                platform_only: false,
                peer_size: 24,
                score: score.map(d),
                gates,
                daily,
            },
        )
    }

    #[test]
    fn rule_1_a_winner_whose_roas_acceleration_falls_three_days_becomes_fatigued() {
        let decision = run(Some(Label::Winner), Some("76"), &passing(), &days(&FALLING, &NO_IPM_6));

        assert_eq!(decision.label, Label::Fatigued);
        assert_eq!(decision.rule, LabelRule::Fatigued);
        assert_eq!(decision.reason["metric"], "roas_d7");
        assert_eq!(decision.reason["negative_acceleration_days"], 3);
        assert_eq!(decision.reason["spend_not_decreasing"], true);
        assert!(decision.reason.get("failed_gates").is_none());
    }

    #[test]
    fn rule_1_ipm_alone_can_make_a_winner_fatigued() {
        let flat_roas = ["1.00", "1.10", "1.20", "1.30", "1.40", "1.50"];
        let falling_ipm = ["10", "11", "12.2", "13.2", "14", "14.4"];

        let decision = run(
            Some(Label::Winner),
            Some("76"),
            &passing(),
            &days(&flat_roas, &falling_ipm),
        );

        assert_eq!(decision.label, Label::Fatigued);
        assert_eq!(decision.reason["metric"], "ipm");
    }

    #[test]
    fn rule_1_needs_spend_not_decreasing() {
        let mut series = days(&FALLING, &NO_IPM_6);
        series[5].spend_usd = Reading::Known(d("100"));

        let decision = run(Some(Label::Winner), Some("76"), &passing(), &series);

        assert_eq!(decision.label, Label::Winner);
        assert_eq!(decision.rule, LabelRule::AllGatesPassed);
        assert!(decision.history_row(&sample_subject(), day("2026-12-10")).is_none());
    }

    #[test]
    fn rule_1_only_applies_to_yesterdays_winner() {
        for previous in [
            None,
            Some(Label::Candidate),
            Some(Label::Underperform),
            Some(Label::Learning),
        ] {
            let decision = run(previous, Some("76"), &passing(), &days(&FALLING, &NO_IPM_6));

            assert_eq!(decision.label, Label::Winner, "{previous:?}");
        }
    }

    #[test]
    fn rule_1_runs_before_the_gates_so_a_failing_winner_is_fatigued_not_demoted() {
        let gates = GateInputs {
            data_trust: Derived::Value(d("10")),
            ..passing()
        };

        let decision = run(Some(Label::Winner), Some("76"), &gates, &days(&FALLING, &NO_IPM_6));

        assert_eq!(decision.label, Label::Fatigued);
        assert_eq!(decision.reason["failed_gates"], json!(["g4_trust"]));
    }

    #[test]
    fn rule_2_recovery_also_needs_a_non_negative_ipm_when_there_is_an_ipm_series() {
        let ipm_falling = ["10", "11", "12.2", "13.2", "14", "14.4"];
        let roas_rising = ["1.00", "1.10", "1.22", "1.36", "1.52", "1.70"];

        let blocked = run(
            Some(Label::Fatigued),
            Some("76"),
            &passing(),
            &days(&roas_rising, &ipm_falling),
        );
        let free = run(
            Some(Label::Fatigued),
            Some("76"),
            &passing(),
            &days(&roas_rising, &NO_IPM_6),
        );

        assert_eq!(blocked.label, Label::Fatigued);
        assert_eq!(blocked.rule, LabelRule::FatiguedHold);
        assert_eq!(free.label, Label::Winner);
        assert_eq!(free.reason["non_negative_acceleration_days"], 3);
    }

    #[test]
    fn rule_2_checks_recovery_before_underperform() {
        let decision = run(Some(Label::Fatigued), Some("50"), &passing(), &days(&RISING, &NO_IPM_5));

        assert_eq!(decision.label, Label::Winner);
    }

    #[test]
    fn rule_2_without_a_score_keeps_fatigued() {
        let falling = days(&FALLING, &NO_IPM_6);

        let decision = run(Some(Label::Fatigued), None, &passing(), &falling);

        assert_eq!(decision.label, Label::Fatigued);
        assert_eq!(decision.rule, LabelRule::FatiguedHold);
    }

    #[test]
    fn rule_2_stays_put_at_exactly_good_score() {
        let falling = days(&FALLING, &NO_IPM_6);

        let decision = run(Some(Label::Fatigued), Some("70"), &passing(), &falling);

        assert_eq!(decision.label, Label::Fatigued);
    }

    #[test]
    fn rule_3_beats_rule_5_when_a_data_gate_fails() {
        let gates = GateInputs {
            active_days: 2,
            ..passing()
        };

        let decision = run(None, Some("99"), &gates, &[]);

        assert_eq!(decision.label, Label::Learning);
        assert_eq!(decision.rule, LabelRule::InsufficientData);
        assert_eq!(decision.reason["failed_gates"], json!(["g1_days"]));
    }

    #[test]
    fn rules_5_and_6_split_at_good_score_inclusive() {
        let gates = GateInputs {
            good_time_ratio: Derived::Value(d("10")),
            ..passing()
        };

        let at = run(None, Some("70"), &gates, &[]);
        let below = run(None, Some("69.99"), &gates, &[]);

        assert_eq!((at.label, at.rule), (Label::Candidate, LabelRule::GoodScore));
        assert_eq!((below.label, below.rule), (Label::Underperform, LabelRule::LowScore));
        assert_eq!(at.reason["score"], "70");
        assert_eq!(below.reason["good_score"], "70");
    }

    #[test]
    fn a_peer_group_below_five_is_learning_even_for_yesterdays_winner() {
        let decision = decide_label(
            &thresholds(),
            &LabelInputs {
                previous: Some(Label::Winner),
                cohort_age: CohortAge::D7,
                platform_only: false,
                peer_size: 4,
                score: None,
                gates: &passing(),
                daily: &days(&FALLING, &NO_IPM_6),
            },
        );

        assert_eq!(decision.label, Label::Learning);
        assert_eq!(decision.rule, LabelRule::PeerGroupTooSmall);
        assert_eq!(decision.reason["peer_size"], 4);
    }

    #[test]
    fn a_platform_only_creative_is_never_winner_or_fatigued_whatever_it_was() {
        for previous in [Some(Label::Winner), Some(Label::Fatigued)] {
            let decision = decide_label(
                &thresholds(),
                &LabelInputs {
                    previous,
                    cohort_age: CohortAge::D7,
                    platform_only: true,
                    peer_size: 24,
                    score: Some(d("99")),
                    gates: &passing(),
                    daily: &days(&FALLING, &NO_IPM_6),
                },
            );

            assert_eq!(decision.label, Label::Candidate, "{previous:?}");
            assert_eq!(decision.rule, LabelRule::PlatformOnlyCap);
            assert!(decision.changed());
        }
    }

    #[test]
    fn history_lists_changes_only_and_the_first_label_has_no_from_label() {
        let first = run(None, Some("80"), &passing(), &[]);
        let same = run(Some(Label::Winner), Some("80"), &passing(), &[]);

        let row = first.history_row(&sample_subject(), day("2026-12-10")).unwrap();

        assert_eq!(row.from_label, None);
        assert_eq!(row.to_label, Label::Winner);
        assert_eq!(row.changed_on, day("2026-12-10"));
        assert_eq!(row.subject_id, "campaign-1");
        assert!(same.history_row(&sample_subject(), day("2026-12-10")).is_none());
    }

    #[test]
    fn gates_are_reported_whatever_the_label_is() {
        let gates = GateInputs {
            installs: Reading::Known(d("10")),
            ..passing()
        };

        let decision = run(Some(Label::Winner), Some("80"), &gates, &[]);

        assert_eq!(decision.gates.failed(), vec![crate::eval::label::Gate::Installs]);
        assert_eq!(decision.gates.to_json()["g3_installs"], false);
    }

    fn sample_subject() -> LabelSubject {
        LabelSubject {
            level: crate::eval::score::Level::Campaign,
            subject_id: "campaign-1".to_owned(),
            app_id: "app-1".to_owned(),
            os: Os::Android,
            platform_code: "meta".to_owned(),
        }
    }

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }
}
