use chrono::{Duration, NaiveDate};

use crate::eval::score::CohortAge;
use crate::writer::config::DEFAULT_REVISION_WINDOW_DAYS;

pub const DEFAULT_WINDOW_DAYS: u32 = 14;
pub const DEFAULT_LOOKBACK_DAYS: u32 = 60;

// Days a Cohort needs before its figures at `age` are complete.
pub fn age_days(age: CohortAge) -> i64 {
    match age {
        CohortAge::D0 => 0,
        CohortAge::D1 => 1,
        CohortAge::D3 => 3,
        CohortAge::D7 => 7,
        CohortAge::D14 => 14,
        CohortAge::D30 => 30,
    }
}

// The dates one Evaluation reads (spec 7.3).
//   - Evaluation window: the `window_days` most recent install days whose Cohort has reached the Cohort Age, so the
//     last one is `eval_date - age`. Every Cohort figure and ratio of the Score is read here.
//   - Lookback: the `lookback_days` up to the eval date (cohort_max_window_days), for "has Spend in" and the cumulative
//     Gate inputs (active days, Spend, installs).
//   - Revision span: the `revision_days` up to the eval date, the Spend revision window Revision Stability reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EvalWindow {
    pub eval_date: NaiveDate,
    pub cohort_age: CohortAge,
    pub window_days: u32,
    pub lookback_days: u32,
    pub revision_days: u32,
}

impl EvalWindow {
    pub fn new(eval_date: NaiveDate, cohort_age: CohortAge) -> Self {
        Self {
            eval_date,
            cohort_age,
            window_days: DEFAULT_WINDOW_DAYS,
            lookback_days: DEFAULT_LOOKBACK_DAYS,
            revision_days: DEFAULT_REVISION_WINDOW_DAYS,
        }
    }

    pub fn window_end(&self) -> NaiveDate {
        self.eval_date - Duration::days(age_days(self.cohort_age))
    }

    pub fn window_start(&self) -> NaiveDate {
        self.window_end() - Duration::days(i64::from(self.window_days.saturating_sub(1)))
    }

    pub fn lookback_start(&self) -> NaiveDate {
        self.eval_date - Duration::days(i64::from(self.lookback_days.saturating_sub(1)))
    }

    pub fn revision_start(&self) -> NaiveDate {
        self.eval_date - Duration::days(i64::from(self.revision_days.saturating_sub(1)))
    }

    // Oldest first.
    pub fn window_dates(&self) -> Vec<NaiveDate> {
        let start = self.window_start();
        (0..i64::from(self.window_days))
            .map(|offset| start + Duration::days(offset))
            .collect()
    }

    // The earliest date any query of one Evaluation reads: the lookback, or an older window start (D30 with a short
    // lookback).
    pub fn earliest(&self) -> NaiveDate {
        self.lookback_start().min(self.window_start())
    }

    // First day of the Good Time Ratio: the `window_days` days ending on the eval date.
    pub fn score_history_start(&self) -> NaiveDate {
        self.eval_date - Duration::days(i64::from(self.window_days.saturating_sub(1)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn the_window_ends_when_the_cohort_reaches_its_age() {
        let window = EvalWindow::new(day("2026-12-14"), CohortAge::D7);

        assert_eq!(window.window_end(), day("2026-12-07"));
        assert_eq!(window.window_start(), day("2026-11-24"));
        assert_eq!(window.window_dates().len(), 14);
        assert_eq!(window.window_dates().first().copied(), Some(day("2026-11-24")));
        assert_eq!(window.window_dates().last().copied(), Some(day("2026-12-07")));
    }

    #[test]
    fn revision_stability_reads_the_30_day_revision_window_ending_on_the_eval_date() {
        let mut window = EvalWindow::new(day("2026-12-14"), CohortAge::D7);

        assert_eq!(window.revision_days, 30);
        assert_eq!(window.revision_start(), day("2026-11-15"));
        window.revision_days = 7;
        assert_eq!(window.revision_start(), day("2026-12-08"));
    }

    #[test]
    fn a_d0_window_ends_on_the_eval_date() {
        let window = EvalWindow::new(day("2026-12-14"), CohortAge::D0);

        assert_eq!(window.window_end(), day("2026-12-14"));
    }

    #[test]
    fn the_lookback_covers_cohort_max_window_days_ending_on_the_eval_date() {
        let window = EvalWindow::new(day("2026-12-14"), CohortAge::D7);

        assert_eq!(window.lookback_start(), day("2026-10-16"));
        assert_eq!(window.earliest(), day("2026-10-16"));
    }

    #[test]
    fn the_score_history_is_the_window_length_ending_on_the_eval_date() {
        let window = EvalWindow::new(day("2026-12-14"), CohortAge::D7);

        assert_eq!(window.score_history_start(), day("2026-12-01"));
    }

    #[test]
    fn earliest_reaches_back_to_an_old_window_when_the_lookback_is_short() {
        let mut window = EvalWindow::new(day("2026-12-14"), CohortAge::D30);
        window.lookback_days = 10;

        assert_eq!(window.earliest(), window.window_start());
    }
}
