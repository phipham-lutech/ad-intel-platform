use std::time::Duration;

use data_core::eval::trust::{SlaConfig, SpendRevision, Tier, TrustInputs, data_trust};
use data_core::metrics::Derived;
use rust_decimal::Decimal;

fn d(text: &str) -> Decimal {
    text.parse().unwrap()
}

fn healthy() -> TrustInputs {
    TrustInputs {
        ok_hours: 24,
        expected_hours: 24,
        tier: Tier::Stabilization,
        last_sync_age: Duration::from_secs(3_600),
        spend_window_usd: d("2000"),
        revisions: Vec::new(),
    }
}

#[test]
fn golden_coverage_of_23_out_of_24_hours_is_95_83() {
    let trust = data_trust(
        &TrustInputs {
            ok_hours: 23,
            ..healthy()
        },
        &SlaConfig::DEFAULT,
    );

    assert_eq!(trust.coverage.value().unwrap().round_dp(2), d("95.83"));
    // 0.5 x 95.8333 + 0.3 x 100 + 0.2 x 100
    assert_eq!(trust.score.value().unwrap().round_dp(2), d("97.92"));
}

#[test]
fn golden_freshness_reaches_zero_at_four_times_the_tier_sla() {
    let sla = SlaConfig::DEFAULT;
    for (tier, sla_secs) in [
        (Tier::Hot, 1_800),
        (Tier::Stabilization, 21_600),
        (Tier::CohortMaturity, 93_600),
    ] {
        let at = |multiple_tenths: u64| {
            data_trust(
                &TrustInputs {
                    tier,
                    last_sync_age: Duration::from_secs(sla_secs * multiple_tenths / 10),
                    ..healthy()
                },
                &sla,
            )
            .freshness
        };

        assert_eq!(at(10), Derived::Value(d("100")));
        assert_eq!(at(25), Derived::Value(d("50")));
        assert_eq!(at(40), Derived::Value(Decimal::ZERO));
        assert_eq!(at(80), Derived::Value(Decimal::ZERO));
    }
}

#[test]
fn golden_revision_stability_is_clamped_to_0_100() {
    let revised = |old: &str, new: &str| {
        data_trust(
            &TrustInputs {
                revisions: vec![SpendRevision {
                    old_spend_usd: d(old),
                    new_spend_usd: d(new),
                }],
                ..healthy()
            },
            &SlaConfig::DEFAULT,
        )
        .revision_stability
    };

    assert_eq!(revised("100", "100"), Derived::Value(d("100")));
    assert_eq!(revised("1000", "1200"), Derived::Value(d("90")));
    assert_eq!(revised("0", "5000"), Derived::Value(Decimal::ZERO));
    assert_eq!(revised("5000", "0"), Derived::Value(Decimal::ZERO));
}
