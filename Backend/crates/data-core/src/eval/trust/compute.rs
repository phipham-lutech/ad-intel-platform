use std::time::Duration;

use rust_decimal::Decimal;

use super::coverage::coverage;
use super::freshness::freshness;
use super::revision::{SpendRevision, revision_stability};
use super::sla::{SlaConfig, Tier};
use crate::metrics::Derived;

const COVERAGE_WEIGHT: Decimal = Decimal::from_parts(5, 0, 0, false, 1);
const FRESHNESS_WEIGHT: Decimal = Decimal::from_parts(3, 0, 0, false, 1);
const REVISION_WEIGHT: Decimal = Decimal::from_parts(2, 0, 0, false, 1);

// What the Data Trust of one subject (Campaign or Creative) is computed from, all read for its evaluation window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrustInputs {
    pub ok_hours: u32,
    pub expected_hours: u32,
    pub tier: Tier,
    pub last_sync_age: Duration,
    pub spend_window_usd: Decimal,
    pub revisions: Vec<SpendRevision>,
}

// The three components and their weighted sum. Coverage is kept apart because Gate G4 reads it on its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DataTrust {
    pub coverage: Derived,
    pub freshness: Derived,
    pub revision_stability: Derived,
    pub score: Derived,
}

// Data Trust = 0.5 x Coverage + 0.3 x Freshness + 0.2 x Revision Stability. Any Pending component makes the score
// Pending; otherwise a component that is not defined makes the score None, because a missing part cannot be
// re-weighted away without hiding how little was measured.
pub fn data_trust(inputs: &TrustInputs, sla: &SlaConfig) -> DataTrust {
    let coverage = coverage(inputs.ok_hours, inputs.expected_hours);
    let freshness = freshness(inputs.last_sync_age, sla.for_tier(inputs.tier));
    let revision_stability = revision_stability(inputs.spend_window_usd, &inputs.revisions);
    DataTrust {
        coverage,
        freshness,
        revision_stability,
        score: weighted(coverage, freshness, revision_stability),
    }
}

fn weighted(coverage: Derived, freshness: Derived, revision_stability: Derived) -> Derived {
    let parts = [
        (coverage, COVERAGE_WEIGHT),
        (freshness, FRESHNESS_WEIGHT),
        (revision_stability, REVISION_WEIGHT),
    ];
    if parts.iter().any(|(part, _)| part.is_pending()) {
        return Derived::Pending;
    }
    let sum = parts.iter().try_fold(Decimal::ZERO, |sum, (part, weight)| {
        sum.checked_add(part.value()?.checked_mul(*weight)?)
    });
    sum.map_or(Derived::None, Derived::Value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn inputs() -> TrustInputs {
        TrustInputs {
            ok_hours: 24,
            expected_hours: 24,
            tier: Tier::Hot,
            last_sync_age: Duration::from_secs(60),
            spend_window_usd: d("1000"),
            revisions: Vec::new(),
        }
    }

    #[test]
    fn a_perfectly_healthy_subject_scores_100() {
        let trust = data_trust(&inputs(), &SlaConfig::DEFAULT);

        assert_eq!(trust.score, Derived::Value(d("100")));
    }

    #[test]
    fn the_score_weights_coverage_freshness_and_revision_stability() {
        let subject = TrustInputs {
            ok_hours: 12,
            expected_hours: 24,
            // 2.5 x the 30 minute Hot SLA, halfway down the slope
            last_sync_age: Duration::from_secs(4_500),
            revisions: vec![SpendRevision {
                old_spend_usd: d("500"),
                new_spend_usd: d("600"),
            }],
            ..inputs()
        };

        let trust = data_trust(&subject, &SlaConfig::DEFAULT);

        assert_eq!(trust.coverage, Derived::Value(d("50")));
        assert_eq!(trust.freshness, Derived::Value(d("50")));
        assert_eq!(trust.revision_stability, Derived::Value(d("90")));
        // 0.5 x 50 + 0.3 x 50 + 0.2 x 90
        assert_eq!(trust.score, Derived::Value(d("58")));
    }

    #[test]
    fn freshness_uses_the_sla_of_the_subject_tier() {
        let subject = TrustInputs {
            tier: Tier::CohortMaturity,
            last_sync_age: Duration::from_secs(20 * 3_600),
            ..inputs()
        };

        assert_eq!(
            data_trust(&subject, &SlaConfig::DEFAULT).freshness,
            Derived::Value(d("100"))
        );
        let hot = TrustInputs {
            tier: Tier::Hot,
            ..subject
        };
        assert_eq!(
            data_trust(&hot, &SlaConfig::DEFAULT).freshness,
            Derived::Value(Decimal::ZERO)
        );
    }

    #[test]
    fn a_configured_sla_changes_freshness() {
        let relaxed = SlaConfig {
            hot: Duration::from_secs(7_200),
            ..SlaConfig::DEFAULT
        };
        let subject = TrustInputs {
            last_sync_age: Duration::from_secs(3_600),
            ..inputs()
        };

        assert_eq!(data_trust(&subject, &relaxed).freshness, Derived::Value(d("100")));
        assert_ne!(
            data_trust(&subject, &SlaConfig::DEFAULT).freshness,
            Derived::Value(d("100"))
        );
    }

    #[test]
    fn a_component_that_is_not_defined_leaves_the_score_undefined() {
        let subject = TrustInputs {
            spend_window_usd: Decimal::ZERO,
            ..inputs()
        };

        let trust = data_trust(&subject, &SlaConfig::DEFAULT);

        assert_eq!(trust.revision_stability, Derived::None);
        assert_eq!(trust.score, Derived::None);
        assert_eq!(trust.coverage, Derived::Value(d("100")));
    }

    #[test]
    fn weighted_pending_beats_none() {
        assert_eq!(
            weighted(Derived::Pending, Derived::None, Derived::Value(d("1"))),
            Derived::Pending
        );
    }
}
