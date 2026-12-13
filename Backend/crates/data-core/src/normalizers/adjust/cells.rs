use std::str::FromStr;

use chrono::NaiveDate;
use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::Value;

use crate::ingest::mmp::AgeSeries;
use crate::ingest::normalizer::NormalizeError;

use super::fields::AgeNames;

// The rows of an Adjust Report Service response (`{"rows": [...], "warnings": [...]}`). A response without the array
// is not a report, so the whole message fails instead of reading as an empty day.
pub fn rows_of(payload: &Value) -> Result<&[Value], NormalizeError> {
    payload
        .get("rows")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .ok_or_else(|| NormalizeError::new("Adjust payload has no rows array"))
}

// The first of `names` that holds a value. A key that is absent and a key that is null are the same here: Adjust has
// not delivered the figure. Callers decide what that means (Pending for a metric, missing for a dimension).
fn cell<'a>(row: &'a Value, names: &[&str]) -> Option<&'a Value> {
    names
        .iter()
        .find_map(|name| row.get(*name).filter(|value| !value.is_null()))
}

fn bad(index: usize, names: &[&str], detail: impl std::fmt::Display) -> NormalizeError {
    NormalizeError::new(format!(
        "row {index}: column {}: {detail}",
        names.first().copied().unwrap_or("?")
    ))
}

pub fn ensure_object(index: usize, row: &Value) -> Result<(), NormalizeError> {
    if row.is_object() {
        Ok(())
    } else {
        Err(NormalizeError::new(format!("row {index} is not an object")))
    }
}

// A dimension value as text, trimmed. Adjust sends ids as strings, but a numeric id is accepted too.
pub fn text(index: usize, row: &Value, names: &[&str]) -> Result<Option<String>, NormalizeError> {
    match cell(row, names) {
        None => Ok(None),
        Some(Value::String(value)) => Ok(Some(value.trim().to_owned()).filter(|value| !value.is_empty())),
        Some(Value::Number(number)) => Ok(Some(number.to_string())),
        Some(other) => Err(bad(index, names, format!("{other} is not text"))),
    }
}

pub fn required_text(index: usize, row: &Value, names: &[&str]) -> Result<String, NormalizeError> {
    text(index, row, names)?.ok_or_else(|| bad(index, names, "is missing"))
}

pub fn date(index: usize, row: &Value, names: &[&str]) -> Result<NaiveDate, NormalizeError> {
    let value = required_text(index, row, names)?;
    NaiveDate::parse_from_str(&value, "%Y-%m-%d")
        .map_err(|err| bad(index, names, format!("{value:?} is not a date: {err}")))
}

// An exact decimal. None means Adjust has not delivered the figure (absent, null or empty text): Pending, never 0.
pub fn decimal(index: usize, row: &Value, names: &[&str]) -> Result<Option<Decimal>, NormalizeError> {
    let raw = match cell(row, names) {
        None => return Ok(None),
        Some(Value::String(value)) => value.trim().to_owned(),
        Some(Value::Number(number)) => number.to_string(),
        Some(other) => return Err(bad(index, names, format!("{other} is not a number"))),
    };
    if raw.is_empty() {
        return Ok(None);
    }
    Decimal::from_str(&raw)
        .or_else(|_| Decimal::from_scientific(&raw))
        .map(Some)
        .map_err(|_| bad(index, names, format!("{raw:?} is not a number")))
}

pub fn count(index: usize, row: &Value, names: &[&str]) -> Result<Option<i64>, NormalizeError> {
    let Some(value) = decimal(index, row, names)? else {
        return Ok(None);
    };
    if !value.fract().is_zero() {
        return Err(bad(index, names, format!("{value} is not a whole number")));
    }
    value
        .to_i64()
        .map(Some)
        .ok_or_else(|| bad(index, names, format!("{value} does not fit a count")))
}

pub fn age_series(index: usize, row: &Value, names: &AgeNames) -> Result<AgeSeries, NormalizeError> {
    let mut values = [None; 6];
    for (slot, age_names) in values.iter_mut().zip(names.iter()) {
        *slot = decimal(index, row, age_names)?;
    }
    Ok(AgeSeries::from_values(values))
}

// Adjust writes the OS as android or ios in lower case; other spellings are folded so the validator sees one form.
pub fn os(index: usize, row: &Value, names: &[&str]) -> Result<Option<String>, NormalizeError> {
    Ok(text(index, row, names)?.map(|value| value.to_ascii_lowercase()))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn dec(text: &str) -> Decimal {
        Decimal::from_str(text).unwrap()
    }

    #[test]
    fn absent_null_and_blank_are_pending_and_zero_is_a_value() {
        let row = json!({"a": "0", "b": null, "c": "  ", "d": 0, "e": "12.50"});
        assert_eq!(decimal(0, &row, &["a"]).unwrap(), Some(dec("0")));
        assert_eq!(decimal(0, &row, &["b"]).unwrap(), None);
        assert_eq!(decimal(0, &row, &["c"]).unwrap(), None);
        assert_eq!(decimal(0, &row, &["missing"]).unwrap(), None);
        assert_eq!(decimal(0, &row, &["d"]).unwrap(), Some(dec("0")));
        assert_eq!(decimal(0, &row, &["e"]).unwrap().unwrap().to_string(), "12.50");
    }

    #[test]
    fn the_first_alias_with_a_value_wins_and_a_null_alias_falls_through() {
        let row = json!({"first": null, "second": "7"});
        assert_eq!(decimal(0, &row, &["first", "second"]).unwrap(), Some(dec("7")));
        let both = json!({"first": "1", "second": "7"});
        assert_eq!(decimal(0, &both, &["first", "second"]).unwrap(), Some(dec("1")));
    }

    #[test]
    fn numbers_in_json_and_in_scientific_notation_are_exact_decimals() {
        let row = json!({"n": 1.25, "s": "1.5e-3", "i": 150});
        assert_eq!(decimal(0, &row, &["n"]).unwrap(), Some(dec("1.25")));
        assert_eq!(decimal(0, &row, &["s"]).unwrap(), Some(dec("0.0015")));
        assert_eq!(count(0, &row, &["i"]).unwrap(), Some(150));
    }

    #[test]
    fn text_that_is_not_a_number_fails_the_row_and_names_the_column() {
        let err = decimal(3, &json!({"installs": "many"}), &["installs"]).unwrap_err();
        assert!(err.detail.contains("row 3"), "{}", err.detail);
        assert!(err.detail.contains("installs"), "{}", err.detail);
        assert!(decimal(0, &json!({"x": true}), &["x"]).is_err());
        assert!(decimal(0, &json!({"x": [1]}), &["x"]).is_err());
    }

    #[test]
    fn counts_must_be_whole_numbers() {
        assert_eq!(count(0, &json!({"c": "150.0"}), &["c"]).unwrap(), Some(150));
        assert!(count(0, &json!({"c": "1.5"}), &["c"]).is_err());
        assert_eq!(count(0, &json!({"c": null}), &["c"]).unwrap(), None);
    }

    #[test]
    fn dates_are_calendar_days_and_ids_may_be_numbers() {
        let row = json!({"day": "2026-12-12", "id": 9900000032001_u64, "blank": " "});
        assert_eq!(date(0, &row, &["day"]).unwrap().to_string(), "2026-12-12");
        assert_eq!(required_text(0, &row, &["id"]).unwrap(), "9900000032001");
        assert_eq!(text(0, &row, &["blank"]).unwrap(), None);
        assert!(date(0, &json!({"day": "12/12/2026"}), &["day"]).is_err());
        assert!(required_text(0, &row, &["nope"]).is_err());
    }

    #[test]
    fn a_report_without_a_rows_array_is_not_an_empty_report() {
        assert!(rows_of(&json!({"rows": []})).unwrap().is_empty());
        assert!(rows_of(&json!({"data": []})).is_err());
        assert!(rows_of(&json!([])).is_err());
    }

    #[test]
    fn os_is_folded_to_lower_case() {
        assert_eq!(
            os(0, &json!({"os_name": "iOS"}), &["os_name"]).unwrap().as_deref(),
            Some("ios")
        );
        assert_eq!(os(0, &json!({}), &["os_name"]).unwrap(), None);
    }

    #[test]
    fn age_series_reads_every_age_with_pending_for_absent_columns() {
        let row = json!({"ad_revenue_d0": "12.50", "ad_revenue_d1": "0", "ad_revenue_total_d3": "4"});
        let names: AgeNames = [
            &["ad_revenue_d0"],
            &["ad_revenue_d1"],
            &["ad_revenue_d3", "ad_revenue_total_d3"],
            &["ad_revenue_d7"],
            &["ad_revenue_d14"],
            &["ad_revenue_d30"],
        ];
        let series = age_series(0, &row, &names).unwrap();
        assert_eq!(series.values()[0], Some(dec("12.50")));
        assert_eq!(series.values()[1], Some(dec("0")));
        assert_eq!(series.values()[2], Some(dec("4")));
        assert_eq!(series.values()[3], None);
    }
}
