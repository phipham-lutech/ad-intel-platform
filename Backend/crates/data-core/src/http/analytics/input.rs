use axum::Json;
use axum::extract::{FromRequest, Request};
use chrono::NaiveDate;
use contracts::common_v1;
use serde::de::DeserializeOwned;
use serde_json::Value;
use sqlx::types::Uuid;

use super::error::ApiError;

// The widest range any analytics call may ask for. The daily series of the contract holds at most this many points.
pub const MAX_RANGE_DAYS: i64 = 92;

// A JSON body read into a contract type. A body that is not JSON is a 400; JSON that breaks the contract (a missing
// field, a wrong pattern, an unknown field) is a 422 whose message names the JSON Pointer of the first problem.
pub struct Body<T>(pub T);

impl<S, T> FromRequest<S> for Body<T>
where
    S: Send + Sync,
    T: DeserializeOwned,
{
    type Rejection = ApiError;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        let Json(value) = Json::<Value>::from_request(request, state)
            .await
            .map_err(|rejection| ApiError::Malformed(rejection.status(), rejection.body_text()))?;
        contracts::runtime::from_value_located::<T>(value)
            .map(Body)
            .map_err(ApiError::Invalid)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Window {
    pub from: NaiveDate,
    pub to: NaiveDate,
}

impl Window {
    pub fn parse(range: &common_v1::DateRange) -> Result<Self, ApiError> {
        let date = |name: &str, text: &str| {
            NaiveDate::parse_from_str(text, "%Y-%m-%d")
                .map_err(|_| ApiError::invalid(format!("range.{name} is not a calendar date")))
        };
        let from = date("from", range.from.as_str())?;
        let to = date("to", range.to.as_str())?;
        if from > to {
            return Err(ApiError::invalid("range.from is after range.to"));
        }
        let days = (to - from).num_days() + 1;
        if days > MAX_RANGE_DAYS {
            return Err(ApiError::invalid(format!(
                "range covers {days} days, the most allowed is {MAX_RANGE_DAYS}"
            )));
        }
        Ok(Self { from, to })
    }

    pub fn days(&self) -> impl Iterator<Item = NaiveDate> {
        self.from.iter_days().take_while(|day| *day <= self.to)
    }
}

// The Evaluation job's lookback: the `days` calendar days ending on and including the eval date.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Lookback {
    pub from: NaiveDate,
    pub until: NaiveDate,
}

impl Lookback {
    pub fn ending(until: NaiveDate, days: u32) -> Self {
        let back = chrono::Days::new(u64::from(days.saturating_sub(1)));
        Self {
            from: until.checked_sub_days(back).unwrap_or(NaiveDate::MIN),
            until,
        }
    }
}

// The App Scope api resolved plus the optional OS and Ad Platform filters. An empty `app_ids` is a scope that sees
// nothing, never all Apps: callers check `is_empty` before they touch the database.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scope {
    pub app_ids: Vec<Uuid>,
    pub os: Option<&'static str>,
    pub platform: Option<String>,
}

impl Scope {
    pub fn new(
        app_ids: &[common_v1::Uuid],
        os: Option<common_v1::Os>,
        platform: Option<&common_v1::PlatformCode>,
    ) -> Result<Self, ApiError> {
        let mut parsed: Vec<Uuid> = Vec::with_capacity(app_ids.len());
        for app_id in app_ids {
            let id = Uuid::parse_str(app_id.as_str()).map_err(|_| ApiError::invalid("app_ids holds a bad UUID"))?;
            if !parsed.contains(&id) {
                parsed.push(id);
            }
        }
        Ok(Self {
            app_ids: parsed,
            os: os.map(common_v1::Os::as_str),
            platform: platform.map(|code| code.as_str().to_owned()),
        })
    }

    pub fn is_empty(&self) -> bool {
        self.app_ids.is_empty()
    }
}

pub fn parse_uuid(id: &common_v1::Uuid, name: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(id.as_str()).map_err(|_| ApiError::invalid(format!("{name} is not a UUID")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn range(from: &str, to: &str) -> common_v1::DateRange {
        common_v1::DateRange {
            from: common_v1::CalendarDate::try_from(from.to_owned()).unwrap(),
            to: common_v1::CalendarDate::try_from(to.to_owned()).unwrap(),
        }
    }

    #[test]
    fn a_range_of_one_day_is_allowed() {
        let window = Window::parse(&range("2026-12-01", "2026-12-01")).unwrap();
        assert_eq!(window.days().count(), 1);
    }

    #[test]
    fn a_range_may_span_up_to_92_days() {
        assert_eq!(
            Window::parse(&range("2026-10-01", "2026-12-31"))
                .unwrap()
                .days()
                .count(),
            92
        );
        assert!(Window::parse(&range("2026-09-30", "2026-12-31")).is_err());
    }

    #[test]
    fn a_reversed_range_and_an_impossible_date_are_refused() {
        assert!(Window::parse(&range("2026-12-02", "2026-12-01")).is_err());
        assert!(Window::parse(&range("2026-02-30", "2026-03-01")).is_err());
    }

    #[test]
    fn duplicate_app_ids_collapse_and_an_empty_list_stays_empty() {
        let app = |text: &str| common_v1::Uuid::try_from(text.to_owned()).unwrap();
        let id = "00000000-0000-4000-8000-000000000001";
        let scope = Scope::new(&[app(id), app(id)], None, None).unwrap();
        assert_eq!(scope.app_ids.len(), 1);
        assert!(Scope::new(&[], None, None).unwrap().is_empty());
    }

    #[test]
    fn a_lookback_counts_back_from_and_including_the_eval_date() {
        let day = |text: &str| NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap();
        let sixty = Lookback::ending(day("2026-12-07"), 60);
        assert_eq!((sixty.from, sixty.until), (day("2026-10-09"), day("2026-12-07")));
        assert_eq!(Lookback::ending(day("2026-12-07"), 1).from, day("2026-12-07"));
        assert_eq!(Lookback::ending(day("2026-12-07"), 0).from, day("2026-12-07"));
    }
}
