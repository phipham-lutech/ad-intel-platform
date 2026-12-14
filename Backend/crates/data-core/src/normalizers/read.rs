use std::str::FromStr;

use chrono::NaiveDate;
use rust_decimal::Decimal;
use serde_json::Value;

use crate::ingest::normalizer::NormalizeError;

// The row-level readers the per-platform normalizers share. A Raw Payload is whatever the platform answered, so every
// reader says which row and field it choked on, and nothing here guesses a value the payload does not carry.

// Where the rows of one platform response sit. `containers` are the dotted paths of the row list; `markers` are keys a
// page carries even when it has no rows (Google leaves `results` out of an empty page but still sends `fieldMask`).
#[derive(Clone, Copy)]
pub struct PageShape {
    pub containers: &'static [&'static str],
    pub markers: &'static [&'static str],
}

impl PageShape {
    fn rows_of<'a>(&self, page: &'a Value) -> Option<Vec<&'a Value>> {
        for path in self.containers {
            if let Some(Value::Array(items)) = at(page, path) {
                return Some(items.iter().collect());
            }
        }
        let empty = page
            .as_object()
            .is_some_and(|object| object.is_empty() || self.markers.iter().any(|marker| at(page, marker).is_some()));
        empty.then(Vec::new)
    }
}

// The rows of a payload. A payload is one platform response (an object holding the rows under one of the containers),
// or the list of such pages a puller collected, or a bare list of rows. A list element that is not a page is a row
// itself. An object that is not a page, such as an API error body, is an error, never an empty result.
pub fn rows<'a>(payload: &'a Value, shape: &PageShape, what: &str) -> Result<Vec<&'a Value>, NormalizeError> {
    match payload {
        Value::Array(elements) => {
            let mut rows = Vec::with_capacity(elements.len());
            for element in elements {
                match shape.rows_of(element) {
                    Some(page) => rows.extend(page),
                    None => rows.push(element),
                }
            }
            Ok(rows)
        }
        Value::Object(_) => shape.rows_of(payload).ok_or_else(|| {
            NormalizeError::new(format!(
                "payload has no {what} list under {}",
                shape
                    .containers
                    .iter()
                    .map(|path| format!("{path:?}"))
                    .collect::<Vec<_>>()
                    .join(" or ")
            ))
        }),
        _ => Err(NormalizeError::new(format!(
            "payload is not an object or a list, it has no {what}"
        ))),
    }
}

pub fn at<'a>(value: &'a Value, path: &str) -> Option<&'a Value> {
    path.split('.')
        .try_fold(value, |current, key| current.get(key))
        .filter(|found| !found.is_null())
}

#[derive(Clone, Copy)]
pub struct Row<'a> {
    value: &'a Value,
    index: usize,
    what: &'static str,
}

impl<'a> Row<'a> {
    pub fn new(value: &'a Value, index: usize, what: &'static str) -> Result<Self, NormalizeError> {
        let row = Self { value, index, what };
        if value.is_object() {
            Ok(row)
        } else {
            Err(row.error("is not an object"))
        }
    }

    pub fn value(&self) -> &'a Value {
        self.value
    }

    pub fn error(&self, why: impl std::fmt::Display) -> NormalizeError {
        NormalizeError::new(format!("{} {} {why}", self.what, self.index))
    }

    // The first of `paths` that the row carries, a JSON null counting as absent.
    pub fn get(&self, paths: &[&str]) -> Option<&'a Value> {
        paths.iter().find_map(|path| at(self.value, path))
    }

    // Identifiers and names: a string, or an integer that a platform sent unquoted.
    pub fn text(&self, paths: &[&str]) -> Result<String, NormalizeError> {
        self.opt_text(paths)?
            .ok_or_else(|| self.error(format!("has no {}", paths[0])))
    }

    pub fn opt_text(&self, paths: &[&str]) -> Result<Option<String>, NormalizeError> {
        match self.get(paths) {
            None => Ok(None),
            Some(Value::String(text)) => Ok(Some(text.clone())),
            Some(Value::Number(number)) if number.is_i64() || number.is_u64() => Ok(Some(number.to_string())),
            Some(other) => Err(self.error(format!("has {other} in {}, expected text", paths[0]))),
        }
    }

    pub fn count(&self, paths: &[&str]) -> Result<i64, NormalizeError> {
        self.opt_count(paths)?
            .ok_or_else(|| self.error(format!("has no {}", paths[0])))
    }

    pub fn opt_count(&self, paths: &[&str]) -> Result<Option<i64>, NormalizeError> {
        self.get(paths).map(|value| self.count_of(value, paths[0])).transpose()
    }

    pub fn count_of(&self, value: &Value, field: &str) -> Result<i64, NormalizeError> {
        parse_count(value).ok_or_else(|| self.error(format!("has {value} in {field}, expected a whole number")))
    }

    pub fn decimal(&self, paths: &[&str]) -> Result<Decimal, NormalizeError> {
        let value = self
            .get(paths)
            .ok_or_else(|| self.error(format!("has no {}", paths[0])))?;
        parse_decimal(value)
            .ok_or_else(|| self.error(format!("has {value} in {}, expected a decimal number", paths[0])))
    }

    pub fn date(&self, paths: &[&str]) -> Result<NaiveDate, NormalizeError> {
        let text = self.text(paths)?;
        parse_date(&text).ok_or_else(|| self.error(format!("has {text:?} in {}, expected YYYY-MM-DD", paths[0])))
    }
}

// Counts arrive as quoted integers (Meta, TikTok, Google int64) or plain integers. A fraction is not a count.
pub fn parse_count(value: &Value) -> Option<i64> {
    match value {
        Value::String(text) => text.trim().parse().ok(),
        Value::Number(number) => number.as_i64(),
        _ => None,
    }
}

// Money arrives as a quoted decimal or a plain number. A plain number is read from its shortest text form, so 25.6
// stays 25.6 and never becomes a binary fraction.
pub fn parse_decimal(value: &Value) -> Option<Decimal> {
    let text = match value {
        Value::String(text) => text.trim().to_owned(),
        Value::Number(number) => number.to_string(),
        _ => return None,
    };
    Decimal::from_str(&text)
        .or_else(|_| Decimal::from_scientific(&text))
        .ok()
}

pub fn parse_date(text: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()
}

// "YYYY-MM-DD HH:MM:SS" as TikTok writes a time bucket: the date and the hour it starts in.
pub fn parse_date_hour(text: &str) -> Option<(NaiveDate, u8)> {
    let (date, time) = text.trim().split_once(' ')?;
    Some((parse_date(date)?, parse_hour(time)?))
}

// The hour of "HH:MM:SS" or "HH:MM:SS - HH:MM:SS" (Meta's bucket label); the range check is the validator's job.
pub fn parse_hour(text: &str) -> Option<u8> {
    let digits = text.trim().get(..2)?;
    if !digits.bytes().all(|byte| byte.is_ascii_digit()) || text.trim().as_bytes().get(2) != Some(&b':') {
        return None;
    }
    digits.parse().ok()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const DATA: PageShape = PageShape {
        containers: &["data"],
        markers: &["paging"],
    };
    const NESTED: PageShape = PageShape {
        containers: &["data.list", "list"],
        markers: &["data.page_info"],
    };

    #[test]
    fn rows_reads_a_page_a_list_of_pages_or_a_bare_list() {
        let page = json!({"data": [{"id": "1"}, {"id": "2"}], "paging": {}});
        assert_eq!(rows(&page, &DATA, "x").unwrap().len(), 2);
        let pages = json!([{"data": [{"id": "1"}]}, {"data": [{"id": "2"}, {"id": "3"}]}]);
        assert_eq!(rows(&pages, &DATA, "x").unwrap().len(), 3);
        let bare = json!([{"id": "1"}, {"id": "2"}]);
        assert_eq!(rows(&bare, &DATA, "x").unwrap().len(), 2);
        let nested = json!({"code": 0, "data": {"list": [{"id": "1"}]}});
        assert_eq!(rows(&nested, &NESTED, "x").unwrap().len(), 1);
    }

    #[test]
    fn a_page_without_rows_is_empty_when_it_is_recognisably_a_page() {
        assert!(rows(&json!({}), &DATA, "x").unwrap().is_empty());
        assert!(rows(&json!({"paging": {}}), &DATA, "x").unwrap().is_empty());
        assert!(rows(&json!({"data": []}), &DATA, "x").unwrap().is_empty());
        assert!(
            rows(&json!({"data": {"page_info": {}}}), &NESTED, "x")
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            rows(&json!([{"paging": {}}, {"id": "1"}]), &DATA, "x").unwrap().len(),
            1
        );
    }

    #[test]
    fn rows_rejects_an_error_body_or_a_scalar() {
        let error = rows(&json!({"error": {"message": "denied"}}), &DATA, "x").unwrap_err();
        assert!(error.detail.contains("no x list"), "{error}");
        assert!(rows(&json!("text"), &DATA, "x").is_err());
        assert!(rows(&json!(7), &DATA, "x").is_err());
    }

    #[test]
    fn counts_and_decimals_accept_quoted_and_plain_numbers_and_refuse_fractions() {
        assert_eq!(parse_count(&json!("4200")), Some(4200));
        assert_eq!(parse_count(&json!(4200)), Some(4200));
        assert_eq!(parse_count(&json!("-3")), Some(-3));
        assert_eq!(parse_count(&json!(1.5)), None);
        assert_eq!(parse_count(&json!("1.5")), None);
        assert_eq!(parse_decimal(&json!("612000")), Some(Decimal::from(612_000)));
        assert_eq!(parse_decimal(&json!(25.6)), Some(Decimal::from_str("25.6").unwrap()));
        assert_eq!(parse_decimal(&json!("1E-3")), Some(Decimal::from_str("0.001").unwrap()));
        assert_eq!(parse_decimal(&json!("abc")), None);
        assert_eq!(parse_decimal(&json!(true)), None);
    }

    #[test]
    fn hour_labels_are_read_by_their_first_two_digits() {
        assert_eq!(parse_hour("21:00:00 - 21:59:59"), Some(21));
        assert_eq!(parse_hour("00:00:00"), Some(0));
        assert_eq!(parse_hour("9:00:00"), None);
        assert_eq!(parse_hour("ab:00:00"), None);
        assert_eq!(parse_hour(""), None);
        assert_eq!(
            parse_date_hour("2026-12-12 09:00:00"),
            Some((NaiveDate::from_ymd_opt(2026, 12, 12).unwrap(), 9))
        );
        assert_eq!(parse_date_hour("2026-12-12"), None);
    }

    #[test]
    fn row_readers_name_the_row_and_the_field() {
        let value = json!({"id": 9900000013001_i64, "spend": "x", "n": "7", "null_field": null});
        let row = Row::new(&value, 4, "delivery row").unwrap();
        assert_eq!(row.text(&["id"]).unwrap(), "9900000013001");
        assert_eq!(row.opt_text(&["null_field"]).unwrap(), None);
        assert_eq!(row.count(&["n"]).unwrap(), 7);
        let missing = row.text(&["absent"]).unwrap_err();
        assert_eq!(missing.detail, "delivery row 4 has no absent");
        let bad = row.decimal(&["spend"]).unwrap_err();
        assert!(bad.detail.starts_with("delivery row 4 has \"x\" in spend"), "{bad}");
        assert!(Row::new(&json!(3), 0, "delivery row").is_err());
    }
}
