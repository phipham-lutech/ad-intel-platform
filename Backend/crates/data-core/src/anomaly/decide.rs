use rust_decimal::Decimal;
use sqlx::types::Uuid;

use super::rules::{AnomalyConfig, Finding, Rule, is_consistent};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PriorStatus {
    Open,
    Released,
}

// The newest hold of one rule on one Reporting Hour: the open one when there is one, otherwise the last released one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PriorHold {
    pub id: Uuid,
    pub rule: Rule,
    pub status: PriorStatus,
    pub observed: Decimal,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SlotDecision {
    // The rows of this Reporting Hour are kept out of the fact tables and the watermark becomes anomaly_hold.
    pub hold: bool,
    pub create: Vec<Finding>,
    pub refresh: Vec<(Uuid, Finding)>,
    // Open holds that this pull settles: the reading went back to normal, or repeated the held number.
    pub release: Vec<Uuid>,
}

// FR-ING-08 for one Reporting Hour. A finding blocks the write unless an earlier hold of the same rule recorded a
// number consistent with it: an open hold means the later pull repeated the anomalous reading (so it is real and the
// hold releases itself), a released hold means an operator already accepted that number. An open hold whose rule no
// longer fires released itself too, because the later pull is back to normal.
pub fn decide(config: &AnomalyConfig, findings: &[Finding], prior: &[PriorHold]) -> SlotDecision {
    let mut decision = SlotDecision {
        hold: false,
        create: Vec::new(),
        refresh: Vec::new(),
        release: Vec::new(),
    };
    for finding in findings {
        let earlier = prior.iter().find(|hold| hold.rule == finding.rule);
        match earlier {
            Some(hold) if is_consistent(config, hold.observed, finding.observed) => {
                if hold.status == PriorStatus::Open {
                    decision.release.push(hold.id);
                }
            }
            Some(hold) if hold.status == PriorStatus::Open => {
                decision.hold = true;
                decision.refresh.push((hold.id, *finding));
            }
            _ => {
                decision.hold = true;
                decision.create.push(*finding);
            }
        }
    }
    for hold in prior {
        let still_fires = findings.iter().any(|finding| finding.rule == hold.rule);
        if hold.status == PriorStatus::Open && !still_fires {
            decision.release.push(hold.id);
        }
    }
    // Not blocking: the findings above still become anomaly alerts, but the hour is written as its source returned it.
    if !config.blocking {
        decision.hold = false;
    }
    decision
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn id(n: u128) -> Uuid {
        Uuid::from_u128(n)
    }

    fn finding(rule: Rule, observed: &str) -> Finding {
        Finding {
            rule,
            observed: d(observed),
            baseline: d("100"),
        }
    }

    fn prior(n: u128, rule: Rule, status: PriorStatus, observed: &str) -> PriorHold {
        PriorHold {
            id: id(n),
            rule,
            status,
            observed: d(observed),
        }
    }

    #[test]
    fn a_new_finding_creates_a_hold_and_blocks_the_write() {
        let decision = decide(
            &AnomalyConfig {
                blocking: true,
                ..AnomalyConfig::default()
            },
            &[finding(Rule::SpendSpike, "500")],
            &[],
        );
        assert!(decision.hold);
        assert_eq!(decision.create, vec![finding(Rule::SpendSpike, "500")]);
        assert!(decision.refresh.is_empty() && decision.release.is_empty());
    }

    #[test]
    fn no_finding_and_no_hold_is_a_plain_write() {
        let decision = decide(
            &AnomalyConfig {
                blocking: true,
                ..AnomalyConfig::default()
            },
            &[],
            &[],
        );
        assert!(!decision.hold && decision.create.is_empty() && decision.release.is_empty());
    }

    #[test]
    fn the_same_reading_on_the_next_pull_releases_the_open_hold_and_writes() {
        let held = [prior(1, Rule::SpendSpike, PriorStatus::Open, "500")];
        let decision = decide(
            &AnomalyConfig {
                blocking: true,
                ..AnomalyConfig::default()
            },
            &[finding(Rule::SpendSpike, "510")],
            &held,
        );
        assert!(!decision.hold);
        assert_eq!(decision.release, vec![id(1)]);
        assert!(decision.create.is_empty() && decision.refresh.is_empty());
    }

    #[test]
    fn a_different_anomalous_reading_keeps_the_hold_and_updates_it() {
        let held = [prior(1, Rule::SpendSpike, PriorStatus::Open, "500")];
        let decision = decide(
            &AnomalyConfig {
                blocking: true,
                ..AnomalyConfig::default()
            },
            &[finding(Rule::SpendSpike, "900")],
            &held,
        );
        assert!(decision.hold);
        assert_eq!(decision.refresh, vec![(id(1), finding(Rule::SpendSpike, "900"))]);
        assert!(decision.release.is_empty() && decision.create.is_empty());
    }

    #[test]
    fn a_back_to_normal_reading_releases_the_open_hold_and_writes() {
        let held = [prior(1, Rule::SpendSpike, PriorStatus::Open, "500")];
        let decision = decide(
            &AnomalyConfig {
                blocking: true,
                ..AnomalyConfig::default()
            },
            &[],
            &held,
        );
        assert!(!decision.hold);
        assert_eq!(decision.release, vec![id(1)]);
    }

    #[test]
    fn a_number_an_operator_already_released_is_not_held_again() {
        let released = [prior(1, Rule::SpendSpike, PriorStatus::Released, "500")];
        let decision = decide(
            &AnomalyConfig {
                blocking: true,
                ..AnomalyConfig::default()
            },
            &[finding(Rule::SpendSpike, "505")],
            &released,
        );
        assert!(!decision.hold);
        assert!(decision.create.is_empty() && decision.release.is_empty());
    }

    #[test]
    fn a_new_number_after_an_operator_release_is_held_again() {
        let released = [prior(1, Rule::SpendSpike, PriorStatus::Released, "500")];
        let decision = decide(
            &AnomalyConfig {
                blocking: true,
                ..AnomalyConfig::default()
            },
            &[finding(Rule::SpendSpike, "2000")],
            &released,
        );
        assert!(decision.hold);
        assert_eq!(decision.create, vec![finding(Rule::SpendSpike, "2000")]);
    }

    #[test]
    fn one_blocking_rule_holds_the_hour_even_when_another_rule_is_settled() {
        let held = [prior(1, Rule::SpendSpike, PriorStatus::Open, "500")];
        let findings = [finding(Rule::SpendSpike, "505"), finding(Rule::LinkClickDrop, "3")];
        let decision = decide(
            &AnomalyConfig {
                blocking: true,
                ..AnomalyConfig::default()
            },
            &findings,
            &held,
        );
        assert!(decision.hold);
        assert_eq!(decision.release, vec![id(1)]);
        assert_eq!(decision.create, vec![finding(Rule::LinkClickDrop, "3")]);
    }
}
