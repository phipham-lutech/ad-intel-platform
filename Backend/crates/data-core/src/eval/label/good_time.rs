use rust_decimal::Decimal;

use crate::metrics::Derived;

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);

// Good Time Ratio (input of Gate G5): the share of the days run whose Score reached `good_score`, 0-100. One entry
// per day run, None for a day that has no Score; such a day is a day run and not a Good Day. No days gives None.
pub fn good_time_ratio(daily_scores: &[Option<Decimal>], good_score: Decimal) -> Derived {
    if daily_scores.is_empty() {
        return Derived::None;
    }
    let good_days = daily_scores
        .iter()
        .flatten()
        .filter(|score| **score >= good_score)
        .count();
    Decimal::from(good_days)
        .checked_mul(PERCENT)
        .and_then(|scaled| scaled.checked_div(Decimal::from(daily_scores.len())))
        .map_or(Derived::None, Derived::Value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn scores(values: &[Option<&str>]) -> Vec<Option<Decimal>> {
        values.iter().map(|value| value.map(d)).collect()
    }

    #[test]
    fn the_ratio_counts_days_at_or_above_good_score() {
        let days = scores(&[Some("90"), Some("70"), Some("69.99"), Some("40")]);

        assert_eq!(good_time_ratio(&days, d("70")), Derived::Value(d("50")));
    }

    #[test]
    fn a_day_without_a_score_is_a_day_run_but_not_a_good_day() {
        let days = scores(&[Some("90"), None, Some("80"), None]);

        assert_eq!(good_time_ratio(&days, d("70")), Derived::Value(d("50")));
    }

    #[test]
    fn a_threshold_of_the_formula_version_moves_the_ratio() {
        let days = scores(&[Some("90"), Some("80"), Some("75"), Some("60")]);

        assert_eq!(good_time_ratio(&days, d("70")), Derived::Value(d("75")));
        assert_eq!(good_time_ratio(&days, d("85")), Derived::Value(d("25")));
    }

    #[test]
    fn no_days_has_no_ratio() {
        assert_eq!(good_time_ratio(&[], d("70")), Derived::None);
    }

    #[test]
    fn a_third_of_the_days_is_not_rounded_away() {
        let days = scores(&[Some("90"), Some("10"), Some("10")]);

        let ratio = good_time_ratio(&days, d("70")).value().unwrap();

        assert_eq!(ratio.round_dp(2), d("33.33"));
    }
}
