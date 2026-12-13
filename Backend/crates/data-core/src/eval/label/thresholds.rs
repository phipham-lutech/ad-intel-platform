use std::error::Error;
use std::fmt;
use std::str::FromStr;

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::Value;

use crate::eval::score::Os;

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ThresholdsError {
    NotAnObject,
    NotANumber(&'static str),
    OutOfRange(&'static str),
}

impl fmt::Display for ThresholdsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotAnObject => write!(f, "thresholds must be a JSON object"),
            Self::NotANumber(key) => write!(f, "threshold {key} is not a number"),
            Self::OutOfRange(key) => write!(f, "threshold {key} is outside its allowed range"),
        }
    }
}

impl Error for ThresholdsError {}

// The Gate thresholds and good_score of a Formula Version (formula_versions.thresholds). A key the Formula Version
// leaves out keeps the default it is read against; a key this code does not know is ignored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GateThresholds {
    // G1: active days, at least.
    pub min_days: u32,
    // G2: cumulative Spend in USD, at least.
    pub min_spend_usd: Decimal,
    // G3: cumulative installs, at least.
    pub min_installs: Decimal,
    // G4: Coverage, 0-100, at least.
    pub min_coverage: Decimal,
    // G4: Data Trust, 0-100, at least.
    pub min_data_trust: Decimal,
    // G5: Good Time Ratio, 0-100, at least.
    pub min_good_time_ratio: Decimal,
    // A Good Day has a Score of at least this; also the line between candidate and underperform.
    pub good_score: Decimal,
}

impl GateThresholds {
    // Spec 7.5: 7 days on Android, 10 on iOS or for a subscription App; 2,500 USD; 400 installs; Coverage 90; Data
    // Trust 82; Good Time Ratio 68; good_score 70.
    pub fn spec_default(os: Os, subscription: bool) -> Self {
        let min_days = if os == Os::Ios || subscription { 10 } else { 7 };
        Self {
            min_days,
            min_spend_usd: Decimal::from(2_500),
            min_installs: Decimal::from(400),
            min_coverage: Decimal::from(90),
            min_data_trust: Decimal::from(82),
            min_good_time_ratio: Decimal::from(68),
            good_score: Decimal::from(70),
        }
    }

    // Reads the stored thresholds object. Numbers may be JSON numbers or decimal strings. The minimum days come from
    // winner_min_days_android or winner_min_days_ios (the one of `os`), else from winner_min_days.
    pub fn from_json(value: &Value, os: Os, defaults: &Self) -> Result<Self, ThresholdsError> {
        let object = value.as_object().ok_or(ThresholdsError::NotAnObject)?;
        let number = |key: &'static str| -> Result<Option<Decimal>, ThresholdsError> {
            object.get(key).map(|entry| decimal_of(key, entry)).transpose()
        };
        let days_key = match os {
            Os::Android => "winner_min_days_android",
            Os::Ios => "winner_min_days_ios",
        };
        let days = match number(days_key)? {
            Some(days) => Some((days_key, days)),
            None => number("winner_min_days")?.map(|days| ("winner_min_days", days)),
        };
        let min_days = match days {
            Some((key, days)) => whole_days(key, days)?,
            None => defaults.min_days,
        };
        let non_negative = |key: &'static str, fallback: Decimal| -> Result<Decimal, ThresholdsError> {
            match number(key)? {
                Some(parsed) if parsed.is_sign_negative() && !parsed.is_zero() => Err(ThresholdsError::OutOfRange(key)),
                Some(parsed) => Ok(parsed),
                None => Ok(fallback),
            }
        };
        let percent = |key: &'static str, fallback: Decimal| -> Result<Decimal, ThresholdsError> {
            let parsed = non_negative(key, fallback)?;
            if parsed > PERCENT {
                return Err(ThresholdsError::OutOfRange(key));
            }
            Ok(parsed)
        };
        Ok(Self {
            min_days,
            min_spend_usd: non_negative("winner_min_spend_usd", defaults.min_spend_usd)?,
            min_installs: non_negative("winner_min_installs", defaults.min_installs)?,
            min_coverage: percent("min_coverage", defaults.min_coverage)?,
            min_data_trust: percent("min_data_trust", defaults.min_data_trust)?,
            min_good_time_ratio: percent("min_good_time_ratio", defaults.min_good_time_ratio)?,
            good_score: percent("good_score", defaults.good_score)?,
        })
    }
}

fn decimal_of(key: &'static str, entry: &Value) -> Result<Decimal, ThresholdsError> {
    let text = match entry {
        Value::Number(number) => number.to_string(),
        Value::String(text) => text.trim().to_owned(),
        _ => return Err(ThresholdsError::NotANumber(key)),
    };
    Decimal::from_str(&text)
        .or_else(|_| Decimal::from_scientific(&text))
        .map_err(|_| ThresholdsError::NotANumber(key))
}

fn whole_days(key: &'static str, days: Decimal) -> Result<u32, ThresholdsError> {
    if !days.fract().is_zero() {
        return Err(ThresholdsError::OutOfRange(key));
    }
    days.to_u32().ok_or(ThresholdsError::OutOfRange(key))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    #[test]
    fn spec_defaults_follow_os_and_monetization() {
        assert_eq!(GateThresholds::spec_default(Os::Android, false).min_days, 7);
        assert_eq!(GateThresholds::spec_default(Os::Ios, false).min_days, 10);
        assert_eq!(GateThresholds::spec_default(Os::Android, true).min_days, 10);
        let defaults = GateThresholds::spec_default(Os::Android, false);
        assert_eq!(defaults.min_spend_usd, d("2500"));
        assert_eq!(defaults.min_installs, d("400"));
        assert_eq!(defaults.min_coverage, d("90"));
        assert_eq!(defaults.min_data_trust, d("82"));
        assert_eq!(defaults.min_good_time_ratio, d("68"));
        assert_eq!(defaults.good_score, d("70"));
    }

    #[test]
    fn the_contract_shape_with_per_os_days_is_read() {
        let stored = json!({
            "winner_min_days_android": 6,
            "winner_min_days_ios": 11,
            "winner_min_spend_usd": "3000.50",
            "winner_min_installs": 500,
            "min_coverage": "91",
            "min_data_trust": "83",
            "min_good_time_ratio": "69",
            "good_score": "71"
        });
        let defaults = GateThresholds::spec_default(Os::Android, false);

        let android = GateThresholds::from_json(&stored, Os::Android, &defaults).unwrap();
        let ios = GateThresholds::from_json(&stored, Os::Ios, &defaults).unwrap();

        assert_eq!(android.min_days, 6);
        assert_eq!(ios.min_days, 11);
        assert_eq!(android.min_spend_usd, d("3000.50"));
        assert_eq!(android.min_installs, d("500"));
        assert_eq!(android.min_coverage, d("91"));
        assert_eq!(android.min_data_trust, d("83"));
        assert_eq!(android.min_good_time_ratio, d("69"));
        assert_eq!(android.good_score, d("71"));
    }

    #[test]
    fn a_single_winner_min_days_key_is_read_and_the_per_os_key_wins() {
        let defaults = GateThresholds::spec_default(Os::Android, false);

        let single = GateThresholds::from_json(&json!({"winner_min_days": 9}), Os::Android, &defaults).unwrap();
        let both = GateThresholds::from_json(
            &json!({"winner_min_days": 9, "winner_min_days_android": 5}),
            Os::Android,
            &defaults,
        )
        .unwrap();

        assert_eq!(single.min_days, 9);
        assert_eq!(both.min_days, 5);
    }

    #[test]
    fn missing_keys_keep_the_defaults_and_unknown_keys_are_ignored() {
        let defaults = GateThresholds::spec_default(Os::Ios, false);

        let read = GateThresholds::from_json(&json!({"good_score": 72, "something_new": true}), Os::Ios, &defaults);

        let read = read.unwrap();
        assert_eq!(read.good_score, d("72"));
        assert_eq!(
            read,
            GateThresholds {
                good_score: d("72"),
                ..defaults
            }
        );
    }

    #[test]
    fn bad_values_are_rejected_with_the_key_that_caused_it() {
        let defaults = GateThresholds::spec_default(Os::Android, false);
        let read = |value: Value| GateThresholds::from_json(&value, Os::Android, &defaults);

        assert_eq!(read(json!([])), Err(ThresholdsError::NotAnObject));
        assert_eq!(
            read(json!({"good_score": "high"})),
            Err(ThresholdsError::NotANumber("good_score"))
        );
        assert_eq!(
            read(json!({"min_coverage": null})),
            Err(ThresholdsError::NotANumber("min_coverage"))
        );
        assert_eq!(
            read(json!({"min_coverage": 120})),
            Err(ThresholdsError::OutOfRange("min_coverage"))
        );
        assert_eq!(
            read(json!({"winner_min_spend_usd": "-1"})),
            Err(ThresholdsError::OutOfRange("winner_min_spend_usd"))
        );
        assert_eq!(
            read(json!({"winner_min_days_android": 6.5})),
            Err(ThresholdsError::OutOfRange("winner_min_days_android"))
        );
        assert_eq!(
            read(json!({"winner_min_days": -3})),
            Err(ThresholdsError::OutOfRange("winner_min_days"))
        );
    }
}
