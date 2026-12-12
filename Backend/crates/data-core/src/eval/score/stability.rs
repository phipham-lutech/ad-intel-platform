use rust_decimal::Decimal;

use crate::metrics::Derived;

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);
const SQRT_PRECISION: Decimal = Decimal::from_parts(1, 0, 0, false, 20);
const SQRT_MAX_STEPS: usize = 100;

// S_stab: 100 minus the coefficient of variation (in percent) of a daily series, clamped to 0-100. The series is the
// whole evaluation window, so the population standard deviation is used. Any Pending day makes the result Pending;
// days without a value (Derived::None) are skipped. Fewer than two days or a mean that is not positive has no
// coefficient of variation, so the result is None.
pub fn stability_score(series: &[Derived]) -> Derived {
    if series.iter().any(|day| day.is_pending()) {
        return Derived::Pending;
    }
    let values: Vec<Decimal> = series.iter().filter_map(|day| day.value()).collect();
    match coefficient_of_variation(&values) {
        Some(cv) => Derived::Value((PERCENT - cv).clamp(Decimal::ZERO, PERCENT)),
        None => Derived::None,
    }
}

fn coefficient_of_variation(values: &[Decimal]) -> Option<Decimal> {
    if values.len() < 2 {
        return None;
    }
    let count = Decimal::from(values.len());
    let mean = values
        .iter()
        .try_fold(Decimal::ZERO, |sum, value| sum.checked_add(*value))?
        .checked_div(count)?;
    if mean <= Decimal::ZERO {
        return None;
    }
    let squares = values.iter().try_fold(Decimal::ZERO, |sum, value| {
        let deviation = value.checked_sub(mean)?;
        sum.checked_add(deviation.checked_mul(deviation)?)
    })?;
    let deviation = sqrt(squares.checked_div(count)?)?;
    deviation.checked_div(mean)?.checked_mul(PERCENT)
}

fn sqrt(value: Decimal) -> Option<Decimal> {
    if value.is_sign_negative() {
        return None;
    }
    if value.is_zero() {
        return Some(Decimal::ZERO);
    }
    let two = Decimal::from(2);
    let mut guess = value.max(Decimal::ONE);
    for _ in 0..SQRT_MAX_STEPS {
        let next = guess.checked_add(value.checked_div(guess)?)?.checked_div(two)?;
        let converged = (next - guess).abs() <= SQRT_PRECISION;
        guess = next;
        if converged {
            break;
        }
    }
    Some(guess)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn series(values: &[&str]) -> Vec<Derived> {
        values.iter().map(|text| Derived::Value(d(text))).collect()
    }

    fn close(actual: Derived, expected: &str) {
        let value = actual.value().expect("a value");
        assert!((value - d(expected)).abs() < d("0.0001"), "{value} vs {expected}");
    }

    #[test]
    fn a_flat_series_is_perfectly_stable() {
        assert_eq!(
            stability_score(&series(&["0.8", "0.8", "0.8"])),
            Derived::Value(d("100"))
        );
    }

    #[test]
    fn stability_is_one_hundred_minus_the_percent_coefficient_of_variation() {
        // mean 2, population variance 2/3, deviation 0.81650, CV 40.8248%
        close(stability_score(&series(&["1", "2", "3"])), "59.1752");
        // mean 5, deviation 1, CV 20%
        close(stability_score(&series(&["4", "6"])), "80");
    }

    #[test]
    fn stability_does_not_depend_on_the_scale_of_the_series() {
        let small = stability_score(&series(&["0.4", "0.6", "0.5"]));
        let large = stability_score(&series(&["40", "60", "50"]));

        close(small, &large.value().unwrap().to_string());
    }

    #[test]
    fn a_very_noisy_series_is_clamped_to_zero() {
        assert_eq!(
            stability_score(&series(&["0", "0", "0", "9"])),
            Derived::Value(Decimal::ZERO)
        );
    }

    #[test]
    fn a_pending_day_makes_the_result_pending() {
        let mut days = series(&["1", "2", "3"]);
        days.push(Derived::Pending);

        assert_eq!(stability_score(&days), Derived::Pending);
    }

    #[test]
    fn days_without_a_value_are_skipped() {
        let mut days = series(&["4", "6"]);
        days.insert(1, Derived::None);

        close(stability_score(&days), "80");
    }

    #[test]
    fn fewer_than_two_values_or_a_zero_mean_has_no_stability() {
        assert_eq!(stability_score(&[]), Derived::None);
        assert_eq!(stability_score(&series(&["3"])), Derived::None);
        assert_eq!(stability_score(&[Derived::Value(d("3")), Derived::None]), Derived::None);
        assert_eq!(stability_score(&series(&["0", "0", "0"])), Derived::None);
    }

    #[test]
    fn sqrt_matches_known_roots() {
        assert_eq!(sqrt(d("0")), Some(Decimal::ZERO));
        assert_eq!(sqrt(d("-1")), None);
        for (square, root) in [("4", "2"), ("2.25", "1.5"), ("0.0001", "0.01"), ("1000000", "1000")] {
            let actual = sqrt(d(square)).unwrap();
            assert!((actual - d(root)).abs() < d("0.000000001"), "{square}");
        }
    }
}
