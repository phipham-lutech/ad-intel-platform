use std::collections::BTreeSet;

use chrono::{Days, Months, NaiveDate};

use super::error::ExportError;

pub const MAX_RANGE_DAYS: i64 = 92;
pub const DEFAULT_RANGE_MONTHS: u32 = 3;
pub const PLATFORMS: [&str; 5] = ["meta", "google", "tiktok", "mintegral", "applovin"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportParams {
    pub store_id: String,
    pub platforms: Vec<String>,
    pub from: NaiveDate,
    pub to: NaiveDate,
}

pub(super) fn first<'a>(pairs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    pairs
        .iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.as_str())
}

// `platform` may repeat and may hold comma-separated values; the result is sorted and without duplicates.
fn platforms(pairs: &[(String, String)]) -> Result<Vec<String>, ExportError> {
    let raw: Vec<&str> = pairs
        .iter()
        .filter(|(name, _)| name == "platform")
        .map(|(_, value)| value.as_str())
        .collect();
    if raw.is_empty() {
        return Err(ExportError::PlatformRequired);
    }
    let mut selected = BTreeSet::new();
    for value in &raw {
        for token in value.split(',').map(str::trim) {
            if !PLATFORMS.contains(&token) {
                return Err(ExportError::PlatformInvalid {
                    value: (*value).to_owned(),
                });
            }
            selected.insert(token.to_owned());
        }
    }
    Ok(selected.into_iter().collect())
}

fn date(pairs: &[(String, String)], key: &str) -> Result<Option<NaiveDate>, ExportError> {
    match first(pairs, key) {
        None => Ok(None),
        Some(value) => NaiveDate::parse_from_str(value, "%Y-%m-%d")
            .map(Some)
            .map_err(|_| ExportError::RangeInvalid {
                from: value.to_owned(),
                to: value.to_owned(),
                max_days: MAX_RANGE_DAYS,
            }),
    }
}

// Three calendar months can cover 93 days (30/09 to 31/12), so the default stops at the longest range allowed.
fn default_from(to: NaiveDate) -> NaiveDate {
    let months_back = to.checked_sub_months(Months::new(DEFAULT_RANGE_MONTHS)).unwrap_or(to);
    let longest = to
        .checked_sub_days(Days::new(MAX_RANGE_DAYS.unsigned_abs() - 1))
        .unwrap_or(to);
    months_back.max(longest)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DateRange {
    pub from: NaiveDate,
    pub to: NaiveDate,
}

impl DateRange {
    // `today` is the calendar date in Asia/Ho_Chi_Minh; it is passed in so the defaults are testable.
    pub fn parse(pairs: &[(String, String)], today: NaiveDate) -> Result<Self, ExportError> {
        let to = date(pairs, "to")?.unwrap_or(today);
        let from = match date(pairs, "from")? {
            Some(from) => from,
            None => default_from(to),
        };
        if from > to || (to - from).num_days() + 1 > MAX_RANGE_DAYS {
            return Err(ExportError::RangeInvalid {
                from: from.to_string(),
                to: to.to_string(),
                max_days: MAX_RANGE_DAYS,
            });
        }
        Ok(Self { from, to })
    }
}

impl ExportParams {
    pub fn parse(pairs: &[(String, String)], today: NaiveDate) -> Result<Self, ExportError> {
        let store_id = first(pairs, "store_id")
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or(ExportError::StoreIdRequired)?
            .to_owned();
        let platforms = platforms(pairs)?;
        let DateRange { from, to } = DateRange::parse(pairs, today)?;
        Ok(Self {
            store_id,
            platforms,
            from,
            to,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(items: &[(&str, &str)]) -> Vec<(String, String)> {
        items.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect()
    }

    fn day(value: &str) -> NaiveDate {
        NaiveDate::parse_from_str(value, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn missing_or_blank_store_id_is_required() {
        let today = day("2026-12-20");
        assert!(matches!(
            ExportParams::parse(&pairs(&[("platform", "meta")]), today),
            Err(ExportError::StoreIdRequired)
        ));
        assert!(matches!(
            ExportParams::parse(&pairs(&[("store_id", "  "), ("platform", "meta")]), today),
            Err(ExportError::StoreIdRequired)
        ));
    }

    #[test]
    fn platform_is_required_and_validated() {
        let today = day("2026-12-20");
        assert!(matches!(
            ExportParams::parse(&pairs(&[("store_id", "com.x")]), today),
            Err(ExportError::PlatformRequired)
        ));
        match ExportParams::parse(&pairs(&[("store_id", "com.x"), ("platform", "meta,foo")]), today) {
            Err(ExportError::PlatformInvalid { value }) => assert_eq!(value, "meta,foo"),
            other => panic!("expected PLATFORM_INVALID, got {other:?}"),
        }
        assert!(matches!(
            ExportParams::parse(&pairs(&[("store_id", "com.x"), ("platform", "")]), today),
            Err(ExportError::PlatformInvalid { .. })
        ));
    }

    #[test]
    fn platforms_accept_commas_and_repeats_sorted_without_duplicates() {
        let params = ExportParams::parse(
            &pairs(&[("store_id", "com.x"), ("platform", "tiktok,meta"), ("platform", "meta")]),
            day("2026-12-20"),
        )
        .unwrap();
        assert_eq!(params.platforms, vec!["meta", "tiktok"]);
    }

    #[test]
    fn default_range_is_three_months_back_from_today() {
        let params = ExportParams::parse(
            &pairs(&[("store_id", "com.x"), ("platform", "meta")]),
            day("2026-12-20"),
        )
        .unwrap();
        assert_eq!(params.to, day("2026-12-20"));
        assert_eq!(params.from, day("2026-09-20"));
    }

    #[test]
    fn default_range_is_never_refused_and_keeps_three_months_when_they_fit() {
        // 2027 is a common year and 2028 a leap year.
        for today in day("2027-01-01")
            .iter_days()
            .take_while(|date| *date <= day("2028-12-31"))
        {
            let range = DateRange::parse(&[], today).unwrap_or_else(|error| panic!("{today}: {error:?}"));
            let three_months_back = today.checked_sub_months(Months::new(3)).unwrap();
            let days = (today - range.from).num_days() + 1;
            assert_eq!(range.to, today);
            assert!(range.from == three_months_back || (range.from > three_months_back && days == 92));
        }
    }

    #[test]
    fn only_to_given_starts_at_most_92_days_back() {
        let range = DateRange::parse(&pairs(&[("to", "2026-12-31")]), day("2027-06-15")).unwrap();
        assert_eq!((range.from, range.to), (day("2026-10-01"), day("2026-12-31")));
        assert!(matches!(
            DateRange::parse(
                &pairs(&[("from", "2026-09-30"), ("to", "2026-12-31")]),
                day("2026-12-31")
            ),
            Err(ExportError::RangeInvalid { .. })
        ));
    }

    #[test]
    fn same_day_request_is_valid() {
        let params = ExportParams::parse(
            &pairs(&[
                ("store_id", "com.x"),
                ("platform", "meta"),
                ("from", "2026-12-20"),
                ("to", "2026-12-20"),
            ]),
            day("2026-12-20"),
        )
        .unwrap();
        assert_eq!(params.from, params.to);
    }

    #[test]
    fn range_over_92_days_or_reversed_is_refused() {
        let today = day("2026-12-20");
        assert!(matches!(
            ExportParams::parse(
                &pairs(&[
                    ("store_id", "com.x"),
                    ("platform", "meta"),
                    ("from", "2026-01-01"),
                    ("to", "2026-12-20")
                ]),
                today
            ),
            Err(ExportError::RangeInvalid { .. })
        ));
        assert!(matches!(
            ExportParams::parse(
                &pairs(&[
                    ("store_id", "com.x"),
                    ("platform", "meta"),
                    ("from", "2026-12-20"),
                    ("to", "2026-12-01")
                ]),
                today
            ),
            Err(ExportError::RangeInvalid { .. })
        ));
    }

    #[test]
    fn malformed_date_is_refused() {
        assert!(matches!(
            ExportParams::parse(
                &pairs(&[("store_id", "com.x"), ("platform", "meta"), ("from", "20-12-2026")]),
                day("2026-12-20")
            ),
            Err(ExportError::RangeInvalid { .. })
        ));
    }
}
