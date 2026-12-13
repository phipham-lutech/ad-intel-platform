use crate::metrics::{Derived, Reading, acceleration};

// Rule 1 and rule 2 of spec 7.5 both look at the last three days.
pub(super) const WINDOW_DAYS: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Window {
    // All of the last three Accelerations are below zero.
    Negative,
    // None of the last three Accelerations is below zero: zero counts as not negative.
    NonNegative,
    // Mixed signs, or a day with no Acceleration (too few days, or a missing day).
    Neither,
}

// `series` has one entry per consecutive day, oldest first, ending on the evaluation date. Three Accelerations need
// five days: Velocity needs two and Acceleration three.
pub(super) fn acceleration_window(series: &[Derived]) -> Window {
    let accelerations = acceleration(series);
    let Some(start) = accelerations.len().checked_sub(WINDOW_DAYS) else {
        return Window::Neither;
    };
    let last: Option<Vec<_>> = accelerations
        .get(start..)
        .map(|days| days.iter().map(|day| day.value()).collect());
    let Some(Some(values)) = last.map(|values| values.into_iter().collect::<Option<Vec<_>>>()) else {
        return Window::Neither;
    };
    if values.iter().all(|value| value.is_sign_negative() && !value.is_zero()) {
        Window::Negative
    } else if values.iter().all(|value| !value.is_sign_negative() || value.is_zero()) {
        Window::NonNegative
    } else {
        Window::Neither
    }
}

// True when Spend did not go down on any of the last three days: four days that never drop from one to the next. A
// Pending day cannot prove it.
pub(super) fn spend_not_decreasing(spend: &[Reading]) -> bool {
    let Some(start) = spend.len().checked_sub(WINDOW_DAYS + 1) else {
        return false;
    };
    let Some(days) = spend.get(start..) else {
        return false;
    };
    let amounts: Option<Vec<_>> = days
        .iter()
        .map(|day| match day {
            Reading::Known(amount) => Some(*amount),
            Reading::Pending => None,
        })
        .collect();
    amounts.is_some_and(|amounts| amounts.windows(2).all(|pair| pair[1] >= pair[0]))
}

#[cfg(test)]
mod tests {
    use rust_decimal::Decimal;

    use super::*;

    fn series(values: &[&str]) -> Vec<Derived> {
        values
            .iter()
            .map(|text| Derived::Value(text.parse::<Decimal>().unwrap()))
            .collect()
    }

    fn spend(values: &[i64]) -> Vec<Reading> {
        values
            .iter()
            .map(|value| Reading::Known(Decimal::from(*value)))
            .collect()
    }

    #[test]
    fn three_falling_accelerations_are_negative() {
        // velocity 0.10 0.12 0.10 0.08 0.04 gives accelerations 0.02 -0.02 -0.02 -0.04
        let days = series(&["1.00", "1.10", "1.22", "1.32", "1.40", "1.44"]);

        assert_eq!(acceleration_window(&days), Window::Negative);
    }

    #[test]
    fn only_two_negative_days_are_not_enough() {
        let days = series(&["1.00", "1.10", "1.22", "1.32", "1.40"]);

        assert_eq!(acceleration_window(&days), Window::Neither);
    }

    #[test]
    fn zero_acceleration_is_non_negative() {
        let days = series(&["1.00", "1.10", "1.20", "1.30", "1.40"]);

        assert_eq!(acceleration_window(&days), Window::NonNegative);
    }

    #[test]
    fn four_days_cannot_give_three_accelerations() {
        let days = series(&["1.00", "1.10", "1.30", "1.60"]);

        assert_eq!(acceleration_window(&days), Window::Neither);
    }

    #[test]
    fn a_missing_day_breaks_the_window() {
        let mut days = series(&["1.00", "1.10", "1.22", "1.32", "1.40", "1.44"]);
        days[3] = Derived::None;

        assert_eq!(acceleration_window(&days), Window::Neither);
        days[3] = Derived::Pending;
        assert_eq!(acceleration_window(&days), Window::Neither);
    }

    #[test]
    fn only_the_last_three_days_matter() {
        // an old negative acceleration followed by three positive ones
        let days = series(&["2.00", "2.20", "2.30", "2.50", "2.80", "3.20"]);

        assert_eq!(acceleration_window(&days), Window::NonNegative);
    }

    #[test]
    fn rising_or_flat_spend_is_not_decreasing_and_a_drop_is() {
        assert!(spend_not_decreasing(&spend(&[500, 520, 520, 600])));
        assert!(spend_not_decreasing(&spend(&[900, 500, 520, 540, 560])));
        assert!(!spend_not_decreasing(&spend(&[500, 520, 519, 600])));
        assert!(!spend_not_decreasing(&spend(&[500, 520, 600])));
    }

    #[test]
    fn a_pending_spend_day_cannot_prove_it() {
        let mut days = spend(&[500, 520, 540, 560]);
        days[2] = Reading::Pending;

        assert!(!spend_not_decreasing(&days));
    }
}
