use rust_decimal::Decimal;

use crate::metrics::Derived;

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);

// Hours with an ok Watermark over the hours that should exist in the evaluation window, as a percentage. No expected
// hours means there is nothing to measure, so the result is None. More ok hours than expected (a window that was
// narrowed after the count) is capped at 100.
pub fn coverage(ok_hours: u32, expected_hours: u32) -> Derived {
    if expected_hours == 0 {
        return Derived::None;
    }
    let ratio = Decimal::from(ok_hours.min(expected_hours)) / Decimal::from(expected_hours);
    Derived::Value(ratio * PERCENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn twenty_three_of_twenty_four_hours_is_95_83() {
        let value = coverage(23, 24).value().unwrap();

        assert_eq!(value.round_dp(2), "95.83".parse::<Decimal>().unwrap());
    }

    #[test]
    fn full_and_empty_coverage_are_the_bounds() {
        assert_eq!(coverage(24, 24), Derived::Value(PERCENT));
        assert_eq!(coverage(0, 24), Derived::Value(Decimal::ZERO));
    }

    #[test]
    fn coverage_is_capped_at_one_hundred() {
        assert_eq!(coverage(30, 24), Derived::Value(PERCENT));
    }

    #[test]
    fn no_expected_hours_has_no_coverage() {
        assert_eq!(coverage(0, 0), Derived::None);
    }
}
