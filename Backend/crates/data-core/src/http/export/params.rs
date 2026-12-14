use std::collections::HashMap;

use chrono::NaiveDate;

use super::error::ExportError;

pub const MAX_RANGE_DAYS: i64 = 92;
pub const TIMEZONE: &str = "Asia/Ho_Chi_Minh";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OsFilter {
    All,
    Android,
    Ios,
}

impl OsFilter {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Android => "android",
            Self::Ios => "ios",
        }
    }

    pub fn matches(self, os: &str) -> bool {
        self == Self::All || self.as_str() == os
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Granularity {
    Daily,
    Hourly,
}

impl Granularity {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Daily => "daily",
            Self::Hourly => "hourly",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Currency {
    Usd,
    Vnd,
}

impl Currency {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Usd => "USD",
            Self::Vnd => "VND",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportParams {
    pub app_id: String,
    pub os: OsFilter,
    pub granularity: Granularity,
    pub from: NaiveDate,
    pub to: NaiveDate,
    pub currency: Currency,
}

impl ExportParams {
    pub fn cache_identity(&self) -> String {
        format!(
            "{}|{}|{}|{}|{}|{}",
            self.app_id,
            self.os.as_str(),
            self.granularity.as_str(),
            self.from,
            self.to,
            self.currency.as_str()
        )
    }
}

fn required<'a>(query: &'a HashMap<String, String>, field: &'static str) -> Result<&'a str, ExportError> {
    query
        .get(field)
        .map(String::as_str)
        .filter(|value| !value.is_empty())
        .ok_or(ExportError::Validation { field })
}

fn date(query: &HashMap<String, String>, field: &'static str) -> Result<NaiveDate, ExportError> {
    NaiveDate::parse_from_str(required(query, field)?, "%Y-%m-%d").map_err(|_| ExportError::Validation { field })
}

impl ExportParams {
    pub fn parse(query: &HashMap<String, String>) -> Result<Self, ExportError> {
        let app_id = required(query, "app_id")?.to_owned();
        let os = match query.get("os").map(String::as_str) {
            None | Some("all") => OsFilter::All,
            Some("android") => OsFilter::Android,
            Some("ios") => OsFilter::Ios,
            Some(_) => return Err(ExportError::Validation { field: "os" }),
        };
        let granularity = match query.get("granularity").map(String::as_str) {
            None | Some("daily") => Granularity::Daily,
            Some("hourly") => Granularity::Hourly,
            Some(_) => return Err(ExportError::Validation { field: "granularity" }),
        };
        let currency = match query.get("currency").map(String::as_str) {
            None | Some("USD") => Currency::Usd,
            Some("VND") => Currency::Vnd,
            Some(_) => return Err(ExportError::Validation { field: "currency" }),
        };
        let from = date(query, "from")?;
        let to = date(query, "to")?;
        if from > to || (to - from).num_days() + 1 > MAX_RANGE_DAYS {
            return Err(ExportError::RangeInvalid {
                from: from.to_string(),
                to: to.to_string(),
                max_days: MAX_RANGE_DAYS,
            });
        }
        Ok(Self {
            app_id,
            os,
            granularity,
            from,
            to,
            currency,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn base() -> Vec<(&'static str, &'static str)> {
        vec![("app_id", "com.x"), ("from", "2026-12-01"), ("to", "2026-12-12")]
    }

    #[test]
    fn defaults_to_all_os_daily_usd() {
        let params = ExportParams::parse(&query(&base())).unwrap();
        assert_eq!(params.os, OsFilter::All);
        assert_eq!(params.granularity, Granularity::Daily);
        assert_eq!(params.currency, Currency::Usd);
    }

    #[test]
    fn from_after_to_is_a_range_error() {
        let result = ExportParams::parse(&query(&[
            ("app_id", "com.x"),
            ("from", "2026-12-12"),
            ("to", "2026-12-01"),
        ]));
        assert!(matches!(result, Err(ExportError::RangeInvalid { .. })));
    }

    #[test]
    fn ninety_two_days_pass_and_ninety_three_fail() {
        let ok = ExportParams::parse(&query(&[("app_id", "a"), ("from", "2026-01-01"), ("to", "2026-04-02")]));
        assert!(ok.is_ok());
        let long = ExportParams::parse(&query(&[("app_id", "a"), ("from", "2026-01-01"), ("to", "2026-04-03")]));
        assert!(matches!(long, Err(ExportError::RangeInvalid { .. })));
    }

    #[test]
    fn malformed_fields_name_the_field() {
        for (field, value) in [
            ("os", "windows"),
            ("granularity", "weekly"),
            ("currency", "EUR"),
            ("from", "2026-02-30"),
        ] {
            let mut pairs = base();
            pairs.retain(|(name, _)| *name != field);
            pairs.push((field, value));
            let result = ExportParams::parse(&query(&pairs));
            assert!(
                matches!(result, Err(ExportError::Validation { field: name }) if name == field),
                "{field}"
            );
        }
        let missing = ExportParams::parse(&query(&[("from", "2026-12-01"), ("to", "2026-12-02")]));
        assert!(matches!(missing, Err(ExportError::Validation { field: "app_id" })));
    }
}
