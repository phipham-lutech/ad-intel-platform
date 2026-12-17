use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::{Value, json};

use crate::eval::label::GateThresholds;
use crate::eval::score::Os;

// Fewer Campaigns with Spend than this and the App has no scale of its own to calibrate on.
pub const MIN_CALIBRATION_SAMPLE: usize = 5;
const SPEND_FLOOR_USD: i64 = 50;
const INSTALLS_FLOOR: i64 = 25;

// Weights of the Formula Version an App gets when nobody has set one (docs/specs/2026-12-17): what a Campaign earns
// differs by how the App makes money, so the weight of revenue, acquisition and retention follows monetization.
// rev, acq, conv, ret, stab, trust in hundredths.
fn weight_hundredths(monetization: &str) -> [i64; 6] {
    match monetization {
        "iaa" => [40, 25, 10, 10, 10, 5],
        "sub" => [30, 15, 15, 25, 10, 5],
        _ => [35, 20, 10, 15, 10, 10],
    }
}

pub fn default_weights(monetization: &str) -> Value {
    let [rev, acq, conv, ret, stab, trust] = weight_hundredths(monetization).map(|value| Decimal::new(value, 2));
    json!({
        "rev": decimal_json(rev),
        "acq": decimal_json(acq),
        "conv": decimal_json(conv),
        "ret": decimal_json(ret),
        "stab": decimal_json(stab),
        "trust": decimal_json(trust),
    })
}

// The Gate thresholds of the Formula Version: the spec 7.5 defaults, except that the Spend and install bars are the
// median Campaign of the App itself (kept inside a floor and the spec default), so a small App is not held to the
// proof a large one needs and a large one is not judged on a handful of dollars. The caller passes the Campaigns that
// have run long enough to pass the days Gate; a long tail of test Campaigns would drag a median of all of them to
// nothing.
pub fn calibrated_thresholds(subscription: bool, spends: &[Decimal], installs: &[Decimal]) -> Value {
    let spec = GateThresholds::spec_default(Os::Android, subscription);
    let ios = GateThresholds::spec_default(Os::Ios, subscription);
    let calibrate = |sample: &[Decimal], floor: i64, ceiling: Decimal| {
        if sample.len() < MIN_CALIBRATION_SAMPLE {
            return ceiling;
        }
        median(sample).round().clamp(Decimal::from(floor), ceiling)
    };
    json!({
        "winner_min_days_android": spec.min_days,
        "winner_min_days_ios": ios.min_days,
        "winner_min_installs": calibrate(installs, INSTALLS_FLOOR, spec.min_installs).to_i64().unwrap_or(0),
        "winner_min_spend_usd": decimal_json(calibrate(spends, SPEND_FLOOR_USD, spec.min_spend_usd)),
        "min_coverage": decimal_json(spec.min_coverage),
        "min_data_trust": decimal_json(spec.min_data_trust),
        "min_good_time_ratio": decimal_json(spec.min_good_time_ratio),
        "good_score": decimal_json(spec.good_score),
    })
}

// Always called with at least MIN_CALIBRATION_SAMPLE values.
fn median(values: &[Decimal]) -> Decimal {
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    let middle = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[middle]
    } else {
        (sorted[middle - 1] + sorted[middle]) / Decimal::TWO
    }
}

// Weights and thresholds go into jsonb as numbers: the database check and Weights::from_json read numbers.
fn decimal_json(value: Decimal) -> Value {
    let value = value.normalize();
    if value.scale() == 0 {
        return value.to_i64().map_or(Value::Null, Value::from);
    }
    serde_json::Number::from_f64(value.to_f64().unwrap_or(0.0)).map_or(Value::Null, Value::Number)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::eval::score::Weights;

    fn dollars(values: &[i64]) -> Vec<Decimal> {
        values.iter().map(|value| Decimal::from(*value)).collect()
    }

    #[test]
    fn every_preset_is_a_valid_set_of_weights() {
        for monetization in ["iaa", "hybrid", "sub", "iap"] {
            assert!(
                Weights::from_json(&default_weights(monetization)).is_ok(),
                "{monetization}"
            );
        }
    }

    #[test]
    fn subscription_apps_weigh_retention_more_and_ad_apps_weigh_revenue_more() {
        let weight = |monetization: &str, key: &str| default_weights(monetization)[key].as_f64().unwrap();

        assert!(weight("sub", "ret") > weight("hybrid", "ret"));
        assert!(weight("hybrid", "ret") > weight("iaa", "ret"));
        assert!(weight("iaa", "rev") > weight("hybrid", "rev"));
        assert!(weight("hybrid", "rev") > weight("sub", "rev"));
    }

    #[test]
    fn thresholds_follow_the_median_campaign_of_the_app() {
        let spends = dollars(&[100, 600, 900, 1_200, 5_000]);
        let installs = dollars(&[20, 120, 300, 500, 2_000]);

        let thresholds = calibrated_thresholds(false, &spends, &installs);

        assert_eq!(thresholds["winner_min_spend_usd"].as_f64(), Some(900.0));
        assert_eq!(thresholds["winner_min_installs"].as_i64(), Some(300));
    }

    #[test]
    fn calibration_stays_between_the_floor_and_the_spec_default() {
        let small = calibrated_thresholds(false, &dollars(&[1, 2, 3, 4, 5]), &dollars(&[1, 2, 3, 4, 5]));
        let large = calibrated_thresholds(false, &dollars(&[9_000; 6]), &dollars(&[9_000; 6]));

        assert_eq!(small["winner_min_spend_usd"].as_f64(), Some(50.0));
        assert_eq!(small["winner_min_installs"].as_i64(), Some(25));
        assert_eq!(large["winner_min_spend_usd"].as_f64(), Some(2_500.0));
        assert_eq!(large["winner_min_installs"].as_i64(), Some(400));
    }

    #[test]
    fn too_few_campaigns_keep_the_spec_defaults() {
        let thresholds = calibrated_thresholds(false, &dollars(&[300, 400, 500, 600]), &dollars(&[60, 70, 80, 90]));

        assert_eq!(thresholds["winner_min_spend_usd"].as_f64(), Some(2_500.0));
        assert_eq!(thresholds["winner_min_installs"].as_i64(), Some(400));
    }

    #[test]
    fn an_even_sample_takes_the_middle_of_the_two_central_values() {
        let spends = dollars(&[100, 400, 600, 1_000, 2_000, 3_000]);

        let thresholds = calibrated_thresholds(false, &spends, &spends);

        assert_eq!(thresholds["winner_min_spend_usd"].as_f64(), Some(800.0));
    }

    #[test]
    fn days_follow_the_spec_for_os_and_subscription() {
        let plain = calibrated_thresholds(false, &[], &[]);
        let subscription = calibrated_thresholds(true, &[], &[]);

        assert_eq!(plain["winner_min_days_android"].as_i64(), Some(7));
        assert_eq!(plain["winner_min_days_ios"].as_i64(), Some(10));
        assert_eq!(subscription["winner_min_days_android"].as_i64(), Some(10));
    }

    #[test]
    fn the_thresholds_are_readable_by_the_evaluation() {
        let thresholds = calibrated_thresholds(false, &dollars(&[300, 500, 700, 900, 1_100]), &dollars(&[1; 5]));
        let defaults = GateThresholds::spec_default(Os::Android, false);

        let read = GateThresholds::from_json(&thresholds, Os::Android, &defaults).unwrap();

        assert_eq!(read.min_spend_usd, Decimal::from(700));
        assert_eq!(read.min_installs, Decimal::from(25));
        assert_eq!(read.min_days, 7);
    }
}
