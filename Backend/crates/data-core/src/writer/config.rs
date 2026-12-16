use std::sync::Arc;

use chrono::{DateTime, NaiveDate, Utc};

use crate::anomaly::AnomalyConfig;
use crate::ingest::time::REPORTING_TIMEZONE;

pub type Clock = Arc<dyn Fn() -> DateTime<Utc> + Send + Sync>;

pub const DEFAULT_REVISION_WINDOW_DAYS: u32 = 30;
pub const REVISION_WINDOW_ENV: &str = "SPEND_REVISION_WINDOW_DAYS";

// The Spend revision window in days; a missing, zero or unreadable value leaves the default.
pub fn revision_window_days_from<F>(lookup: F) -> u32
where
    F: Fn(&str) -> Option<String>,
{
    lookup(REVISION_WINDOW_ENV)
        .and_then(|value| value.trim().parse::<u32>().ok())
        .filter(|days| *days >= 1)
        .unwrap_or(DEFAULT_REVISION_WINDOW_DAYS)
}

pub fn system_clock() -> Clock {
    Arc::new(Utc::now)
}

#[derive(Debug, Clone, PartialEq)]
pub struct WriterConfig {
    pub anomaly: AnomalyConfig,
    // A Reporting Date from this many days back up to yesterday counts as inside the Spend revision window (spec 9.3,
    // the Stabilization range T-8..T-30 included, and the span Revision Stability reads). Today is left out: its Spend
    // is still accumulating, which is not an adjustment.
    pub revision_window_days: u32,
    // Bytes of COPY data sent per message while a batch is staged.
    pub copy_chunk_bytes: usize,
}

impl WriterConfig {
    pub fn from_env() -> Self {
        Self {
            revision_window_days: revision_window_days_from(|key| std::env::var(key).ok()),
            ..Self::default()
        }
    }
}

impl Default for WriterConfig {
    fn default() -> Self {
        Self {
            anomaly: AnomalyConfig::default(),
            revision_window_days: DEFAULT_REVISION_WINDOW_DAYS,
            copy_chunk_bytes: 256 * 1024,
        }
    }
}

// The Reporting Date (UTC+7) of an instant.
pub fn reporting_today(now: DateTime<Utc>) -> NaiveDate {
    now.with_timezone(&REPORTING_TIMEZONE).date_naive()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_reporting_date_turns_over_at_seven_in_the_evening_utc() {
        let at = |text: &str| DateTime::parse_from_rfc3339(text).unwrap().with_timezone(&Utc);
        let day = |text: &str| NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap();
        assert_eq!(reporting_today(at("2026-12-13T16:59:59Z")), day("2026-12-13"));
        assert_eq!(reporting_today(at("2026-12-13T17:00:00Z")), day("2026-12-14"));
    }

    #[test]
    fn the_revision_window_is_30_days_unless_the_environment_says_otherwise() {
        let with = |value: Option<&'static str>| revision_window_days_from(move |_| value.map(str::to_owned));
        assert_eq!(WriterConfig::default().revision_window_days, 30);
        assert_eq!(with(None), 30);
        assert_eq!(with(Some("45")), 45);
        assert_eq!(with(Some(" 14 ")), 14);
        assert_eq!(with(Some("0")), 30);
        assert_eq!(with(Some("many")), 30);
    }
}
