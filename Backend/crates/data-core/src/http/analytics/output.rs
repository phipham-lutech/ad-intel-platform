use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use contracts::common_v1;
use contracts::{List, Text};
use rust_decimal::prelude::ToPrimitive;
use rust_decimal::{Decimal, RoundingStrategy};
use serde::de::DeserializeOwned;
use serde_json::Value;
use sqlx::types::Uuid;

use super::error::ApiError;
use crate::metrics::{Derived, Reading};

// Derived metrics keep six decimals: the stored Spend has six, and a ratio like ROAS 0.000123 must not round to zero.
const RATIO_DECIMALS: u32 = 6;
const COUNT_LIMIT: i64 = 9_007_199_254_740_991;

// The shortest decimal text of a value: no exponent, no trailing zeros, and a zero is always "0".
pub fn plain(value: Decimal) -> String {
    if value.is_zero() {
        "0".to_owned()
    } else {
        value.normalize().to_string()
    }
}

pub fn money(value: Decimal) -> Result<common_v1::Money, ApiError> {
    let value = value.max(Decimal::ZERO);
    common_v1::Money::try_from(plain(value)).map_err(ApiError::contract)
}

pub fn money_reading(reading: Reading) -> Result<Option<common_v1::Money>, ApiError> {
    match reading {
        Reading::Known(value) => money(value).map(Some),
        Reading::Pending => Ok(None),
    }
}

// Pending and "not defined" are both null in the contract; only a number is a value.
pub fn ratio(derived: Derived) -> Result<Option<common_v1::Decimal>, ApiError> {
    derived.value().map(ratio_value).transpose()
}

pub fn ratio_value(value: Decimal) -> Result<common_v1::Decimal, ApiError> {
    let rounded = value.round_dp_with_strategy(RATIO_DECIMALS, RoundingStrategy::MidpointAwayFromZero);
    common_v1::Decimal::try_from(plain(rounded)).map_err(ApiError::contract)
}

pub fn threshold(value: Decimal) -> Result<common_v1::Decimal, ApiError> {
    ratio_value(value)
}

// A 0..100 score. A stored value outside the range is dropped to null rather than invented.
pub fn percent(value: Option<Decimal>) -> Option<common_v1::Percent> {
    let value = value?;
    if value.is_sign_negative() && !value.is_zero() || value > Decimal::ONE_HUNDRED {
        return None;
    }
    common_v1::Percent::try_from(plain(value)).ok()
}

pub fn percent_derived(derived: Derived) -> Option<common_v1::Percent> {
    percent(derived.value())
}

pub fn count(reading: Reading) -> Result<Option<common_v1::Count>, ApiError> {
    match reading {
        Reading::Known(value) => count_value(value).map(Some),
        Reading::Pending => Ok(None),
    }
}

pub fn count_value(value: Decimal) -> Result<common_v1::Count, ApiError> {
    let whole = value
        .trunc()
        .to_i64()
        .map(|number| number.clamp(0, COUNT_LIMIT))
        .ok_or_else(|| ApiError::contract("count does not fit a 64-bit integer"))?;
    common_v1::Count::try_from(whole).map_err(ApiError::contract)
}

pub fn count_i64(value: i64) -> Result<common_v1::Count, ApiError> {
    common_v1::Count::try_from(value.clamp(0, COUNT_LIMIT)).map_err(ApiError::contract)
}

pub fn uuid(value: Uuid) -> Result<common_v1::Uuid, ApiError> {
    common_v1::Uuid::try_from(value.to_string()).map_err(ApiError::contract)
}

pub fn calendar_date(value: NaiveDate) -> Result<common_v1::CalendarDate, ApiError> {
    common_v1::CalendarDate::try_from(value.format("%Y-%m-%d").to_string()).map_err(ApiError::contract)
}

pub fn timestamp(value: DateTime<Utc>) -> Result<common_v1::Timestamp, ApiError> {
    common_v1::Timestamp::try_from(value.to_rfc3339_opts(SecondsFormat::Millis, true)).map_err(ApiError::contract)
}

pub fn platform_code(value: &str) -> Result<common_v1::PlatformCode, ApiError> {
    common_v1::PlatformCode::try_from(value.to_owned()).map_err(ApiError::contract)
}

// A closed set of strings (OS, Label, Cohort Age, Level) read through its own contract type, so a value the database
// holds that the contract does not know becomes None instead of an answer that breaks the contract.
pub fn closed<T: DeserializeOwned>(text: &str) -> Option<T> {
    serde_json::from_value(Value::String(text.to_owned())).ok()
}

pub fn closed_required<T: DeserializeOwned>(text: &str, what: &str) -> Result<T, ApiError> {
    closed(text).ok_or_else(|| ApiError::contract(format!("unknown {what} {text:?}")))
}

// A display name inside the bounds of its contract field. Names are free text from the Ad Platform: an empty one falls
// back to `fallback` and a long one is cut, since the contract bounds are not ours to relax.
pub fn name<const MAX: usize>(raw: &str, fallback: &str) -> Result<Text<1, MAX>, ApiError> {
    let trimmed = raw.trim();
    let source = if trimmed.is_empty() { fallback } else { trimmed };
    let cut: String = source.chars().take(MAX).collect();
    Text::<1, MAX>::try_from(cut).map_err(ApiError::contract)
}

pub fn list<T, const MAX: usize>(items: Vec<T>) -> Result<List<T, 0, MAX>, ApiError> {
    List::try_from(items).map_err(ApiError::contract)
}

pub fn list_exact<T, const N: usize>(items: Vec<T>) -> Result<List<T, N, N>, ApiError> {
    List::try_from(items).map_err(ApiError::contract)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    #[test]
    fn plain_text_has_no_trailing_zeros_exponent_or_negative_zero() {
        assert_eq!(plain(d("12.340000")), "12.34");
        assert_eq!(plain(d("100.00")), "100");
        assert_eq!(plain(d("0.000100")), "0.0001");
        assert_eq!(plain(d("-0.0")), "0");
        assert_eq!(plain(Decimal::ZERO), "0");
    }

    #[test]
    fn money_and_ratio_fit_the_contract_patterns() {
        assert_eq!(money(d("1234.5")).unwrap().as_str(), "1234.5");
        assert_eq!(money(d("-3")).unwrap().as_str(), "0");
        assert_eq!(ratio_value(d("0.12345649")).unwrap().as_str(), "0.123456");
        assert_eq!(ratio_value(d("0.1234565")).unwrap().as_str(), "0.123457");
        assert_eq!(ratio_value(d("-2.5")).unwrap().as_str(), "-2.5");
        assert_eq!(ratio_value(d("0.0000004")).unwrap().as_str(), "0");
    }

    #[test]
    fn pending_and_undefined_are_null_and_zero_is_a_value() {
        assert_eq!(ratio(Derived::Pending).unwrap(), None);
        assert_eq!(ratio(Derived::None).unwrap(), None);
        assert_eq!(ratio(Derived::Value(Decimal::ZERO)).unwrap().unwrap().as_str(), "0");
        assert_eq!(money_reading(Reading::Pending).unwrap(), None);
        assert_eq!(money_reading(Reading::ZERO).unwrap().unwrap().as_str(), "0");
        assert_eq!(count(Reading::Pending).unwrap(), None);
        assert_eq!(count(Reading::ZERO).unwrap().unwrap().get(), 0);
    }

    #[test]
    fn a_percent_outside_zero_to_hundred_is_dropped() {
        assert_eq!(percent(Some(d("73.50"))).unwrap().as_str(), "73.5");
        assert_eq!(percent(Some(d("100"))).unwrap().as_str(), "100");
        assert_eq!(percent(Some(d("0"))).unwrap().as_str(), "0");
        assert!(percent(Some(d("100.01"))).is_none());
        assert!(percent(Some(d("-0.5"))).is_none());
        assert!(percent(None).is_none());
    }

    #[test]
    fn names_are_cut_and_emptied_names_fall_back() {
        let long = "x".repeat(600);
        assert_eq!(name::<512>(&long, "id").unwrap().chars().count(), 512);
        assert_eq!(name::<512>("   ", "fallback-id").unwrap().as_str(), "fallback-id");
        assert_eq!(name::<512>("  Puzzle Q4 ", "id").unwrap().as_str(), "Puzzle Q4");
    }

    #[test]
    fn the_timestamp_matches_the_contract_pattern() {
        let at = DateTime::parse_from_rfc3339("2026-12-14T03:04:05.678Z")
            .unwrap()
            .with_timezone(&Utc);
        assert_eq!(timestamp(at).unwrap().as_str(), "2026-12-14T03:04:05.678Z");
    }

    #[test]
    fn closed_sets_reject_what_the_contract_does_not_know() {
        assert!(closed::<common_v1::Label>("winner").is_some());
        assert!(closed::<common_v1::Label>("mature").is_none());
        assert!(closed::<common_v1::CohortAge>("d7").is_some());
    }
}
