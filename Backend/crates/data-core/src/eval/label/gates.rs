use rust_decimal::Decimal;
use serde_json::{Map, Value};

use super::thresholds::GateThresholds;
use crate::eval::trust::DataTrust;
use crate::metrics::{Derived, Reading};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Gate {
    Days,
    Spend,
    Installs,
    Trust,
    Stability,
}

impl Gate {
    pub const ALL: [Self; 5] = [Self::Days, Self::Spend, Self::Installs, Self::Trust, Self::Stability];

    // The key used in evaluations.gates and in label_history.reason.
    pub fn key(self) -> &'static str {
        match self {
            Self::Days => "g1_days",
            Self::Spend => "g2_spend",
            Self::Installs => "g3_installs",
            Self::Trust => "g4_trust",
            Self::Stability => "g5_stability",
        }
    }
}

// What the five Gates read, all for the evaluation window of one subject. A Pending or undefined value never passes
// a Gate: unknown is not good enough.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GateInputs {
    // Days with delivery so far.
    pub active_days: u32,
    // Cumulative Spend in USD.
    pub spend_usd: Reading,
    // Cumulative installs: Attributed Installs, or for a platform-only Creative the Click-through Installs the Ad
    // Platform reports.
    pub installs: Reading,
    // Coverage, 0-100.
    pub coverage: Derived,
    // Data Trust, 0-100.
    pub data_trust: Derived,
    // Any Pending value in the evaluation window.
    pub has_pending: bool,
    // Good Time Ratio, 0-100: see good_time_ratio.
    pub good_time_ratio: Derived,
}

impl GateInputs {
    // Takes Coverage and Data Trust from a computed DataTrust; a Pending part counts as Pending in the window.
    pub fn with_trust(self, trust: &DataTrust) -> Self {
        let pending = [trust.coverage, trust.freshness, trust.revision_stability, trust.score]
            .iter()
            .any(|part| part.is_pending());
        Self {
            coverage: trust.coverage,
            data_trust: trust.score,
            has_pending: self.has_pending || pending,
            ..self
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GateResults {
    pub days: bool,
    pub spend: bool,
    pub installs: bool,
    pub trust: bool,
    pub stability: bool,
}

impl GateResults {
    pub fn passed(&self, gate: Gate) -> bool {
        match gate {
            Gate::Days => self.days,
            Gate::Spend => self.spend,
            Gate::Installs => self.installs,
            Gate::Trust => self.trust,
            Gate::Stability => self.stability,
        }
    }

    pub fn all_passed(&self) -> bool {
        Gate::ALL.into_iter().all(|gate| self.passed(gate))
    }

    // G1 to G3: enough days, Spend and installs to judge at all.
    pub fn enough_data(&self) -> bool {
        self.days && self.spend && self.installs
    }

    pub fn failed(&self) -> Vec<Gate> {
        Gate::ALL.into_iter().filter(|gate| !self.passed(*gate)).collect()
    }

    // The object stored in evaluations.gates.
    pub fn to_json(&self) -> Value {
        let entries: Map<String, Value> = Gate::ALL
            .into_iter()
            .map(|gate| (gate.key().to_owned(), Value::Bool(self.passed(gate))))
            .collect();
        Value::Object(entries)
    }
}

pub fn check_gates(thresholds: &GateThresholds, inputs: &GateInputs) -> GateResults {
    GateResults {
        days: inputs.active_days >= thresholds.min_days,
        spend: reading_at_least(inputs.spend_usd, thresholds.min_spend_usd),
        installs: reading_at_least(inputs.installs, thresholds.min_installs),
        trust: derived_at_least(inputs.coverage, thresholds.min_coverage)
            && derived_at_least(inputs.data_trust, thresholds.min_data_trust)
            && !inputs.has_pending,
        stability: derived_at_least(inputs.good_time_ratio, thresholds.min_good_time_ratio),
    }
}

fn reading_at_least(reading: Reading, minimum: Decimal) -> bool {
    matches!(reading, Reading::Known(value) if value >= minimum)
}

fn derived_at_least(derived: Derived, minimum: Decimal) -> bool {
    derived.value().is_some_and(|value| value >= minimum)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::eval::score::Os;
    use crate::eval::trust::{SlaConfig, Tier, TrustInputs, data_trust};

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn thresholds() -> GateThresholds {
        GateThresholds::spec_default(Os::Android, false)
    }

    fn passing() -> GateInputs {
        GateInputs {
            active_days: 7,
            spend_usd: Reading::Known(d("2500")),
            installs: Reading::Known(d("400")),
            coverage: Derived::Value(d("90")),
            data_trust: Derived::Value(d("82")),
            has_pending: false,
            good_time_ratio: Derived::Value(d("68")),
        }
    }

    #[test]
    fn every_threshold_is_inclusive() {
        let results = check_gates(&thresholds(), &passing());

        assert!(results.all_passed());
        assert!(results.failed().is_empty());
    }

    #[test]
    fn each_gate_fails_just_below_its_threshold() {
        let cases = [
            (
                GateInputs {
                    active_days: 6,
                    ..passing()
                },
                Gate::Days,
            ),
            (
                GateInputs {
                    spend_usd: Reading::Known(d("2499.99")),
                    ..passing()
                },
                Gate::Spend,
            ),
            (
                GateInputs {
                    installs: Reading::Known(d("399")),
                    ..passing()
                },
                Gate::Installs,
            ),
            (
                GateInputs {
                    coverage: Derived::Value(d("89.99")),
                    ..passing()
                },
                Gate::Trust,
            ),
            (
                GateInputs {
                    data_trust: Derived::Value(d("81.99")),
                    ..passing()
                },
                Gate::Trust,
            ),
            (
                GateInputs {
                    good_time_ratio: Derived::Value(d("67.99")),
                    ..passing()
                },
                Gate::Stability,
            ),
        ];

        for (inputs, gate) in cases {
            assert_eq!(check_gates(&thresholds(), &inputs).failed(), vec![gate], "{gate:?}");
        }
    }

    #[test]
    fn a_pending_window_fails_g4_even_with_perfect_trust() {
        let inputs = GateInputs {
            coverage: Derived::Value(d("100")),
            data_trust: Derived::Value(d("100")),
            has_pending: true,
            ..passing()
        };

        assert_eq!(check_gates(&thresholds(), &inputs).failed(), vec![Gate::Trust]);
    }

    #[test]
    fn pending_and_undefined_values_never_pass() {
        let inputs = GateInputs {
            spend_usd: Reading::Pending,
            installs: Reading::Pending,
            coverage: Derived::Pending,
            data_trust: Derived::None,
            good_time_ratio: Derived::None,
            ..passing()
        };

        let results = check_gates(&thresholds(), &inputs);

        assert_eq!(
            results.failed(),
            vec![Gate::Spend, Gate::Installs, Gate::Trust, Gate::Stability]
        );
        assert!(!results.enough_data());
    }

    #[test]
    fn the_thresholds_of_the_formula_version_are_used() {
        let strict = GateThresholds {
            min_days: 10,
            min_spend_usd: d("5000"),
            min_installs: d("1000"),
            ..thresholds()
        };

        let results = check_gates(&strict, &passing());

        assert_eq!(results.failed(), vec![Gate::Days, Gate::Spend, Gate::Installs]);
    }

    #[test]
    fn to_json_uses_the_evaluation_gate_keys() {
        let inputs = GateInputs {
            active_days: 1,
            ..passing()
        };

        let json = check_gates(&thresholds(), &inputs).to_json();

        assert_eq!(
            json,
            serde_json::json!({
                "g1_days": false,
                "g2_spend": true,
                "g3_installs": true,
                "g4_trust": true,
                "g5_stability": true
            })
        );
    }

    #[test]
    fn with_trust_copies_coverage_and_data_trust() {
        let healthy = data_trust(
            &TrustInputs {
                ok_hours: 24,
                expected_hours: 24,
                tier: Tier::Hot,
                last_sync_age: Duration::from_secs(60),
                spend_window_usd: d("1000"),
                revisions: Vec::new(),
            },
            &SlaConfig::DEFAULT,
        );
        let no_hours = data_trust(
            &TrustInputs {
                ok_hours: 0,
                expected_hours: 0,
                tier: Tier::Hot,
                last_sync_age: Duration::from_secs(60),
                spend_window_usd: d("1000"),
                revisions: Vec::new(),
            },
            &SlaConfig::DEFAULT,
        );

        let trusted = passing().with_trust(&healthy);
        let untrusted = passing().with_trust(&no_hours);

        assert_eq!(trusted.coverage, Derived::Value(d("100")));
        assert_eq!(trusted.data_trust, Derived::Value(d("100")));
        assert!(!trusted.has_pending);
        assert!(check_gates(&thresholds(), &trusted).trust);
        assert_eq!(untrusted.coverage, Derived::None);
        assert!(!check_gates(&thresholds(), &untrusted).trust);
    }

    #[test]
    fn with_trust_flags_a_pending_component_and_keeps_an_earlier_flag() {
        let pending = DataTrust {
            coverage: Derived::Value(d("100")),
            freshness: Derived::Pending,
            revision_stability: Derived::Value(d("100")),
            score: Derived::Pending,
        };
        let healthy = DataTrust {
            freshness: Derived::Value(d("100")),
            score: Derived::Value(d("100")),
            ..pending
        };

        assert!(passing().with_trust(&pending).has_pending);
        assert!(
            GateInputs {
                has_pending: true,
                ..passing()
            }
            .with_trust(&healthy)
            .has_pending
        );
        assert!(!passing().with_trust(&healthy).has_pending);
    }
}
