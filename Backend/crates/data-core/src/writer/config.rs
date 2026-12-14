use std::sync::Arc;

use chrono::{DateTime, NaiveDate, Utc};

use crate::anomaly::AnomalyConfig;
use crate::ingest::time::REPORTING_TIMEZONE;

pub type Clock = Arc<dyn Fn() -> DateTime<Utc> + Send + Sync>;

pub fn system_clock() -> Clock {
    Arc::new(Utc::now)
}

#[derive(Debug, Clone, PartialEq)]
pub struct WriterConfig {
    pub anomaly: AnomalyConfig,
    // A Reporting Date from this many days back up to yesterday counts as inside the Spend revision window (spec 9.3
    // and the Stabilization tier of 7.6). Today is left out: its Spend is still accumulating, which is not an
    // adjustment.
    pub revision_window_days: u32,
    // Bytes of COPY data sent per message while a batch is staged.
    pub copy_chunk_bytes: usize,
}

impl Default for WriterConfig {
    fn default() -> Self {
        Self {
            anomaly: AnomalyConfig::default(),
            revision_window_days: 7,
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
}
