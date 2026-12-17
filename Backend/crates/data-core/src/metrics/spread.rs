use rust_decimal::Decimal;

// The q-quantile (0..1) of the values, interpolated linearly between the two closest ranks (Hyndman-Fan type 7, the
// default of R, NumPy and spreadsheets). None for no values.
pub fn quantile(values: &[Decimal], q: Decimal) -> Option<Decimal> {
    let mut sorted = values.to_vec();
    sorted.sort_unstable();
    let last = sorted.len().checked_sub(1)?;
    let position = Decimal::from(last) * q.clamp(Decimal::ZERO, Decimal::ONE);
    let below = position.floor();
    let lower = usize::try_from(below).ok()?.min(last);
    let upper = (lower + 1).min(last);
    let fraction = position - below;
    Some(sorted[lower] + (sorted[upper] - sorted[lower]) * fraction)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn values(texts: &[&str]) -> Vec<Decimal> {
        texts.iter().map(|text| d(text)).collect()
    }

    #[test]
    fn quartiles_interpolate_between_the_closest_ranks() {
        let seconds = values(&["4", "1", "3", "2"]);
        assert_eq!(quantile(&seconds, d("0.25")), Some(d("1.75")));
        assert_eq!(quantile(&seconds, d("0.5")), Some(d("2.5")));
        assert_eq!(quantile(&seconds, d("0.75")), Some(d("3.25")));
        assert_eq!(quantile(&seconds, Decimal::ZERO), Some(d("1")));
        assert_eq!(quantile(&seconds, Decimal::ONE), Some(d("4")));
    }

    #[test]
    fn one_value_is_every_quantile_and_no_value_has_none() {
        assert_eq!(quantile(&values(&["1.5"]), d("0.25")), Some(d("1.5")));
        assert_eq!(quantile(&[], d("0.5")), None);
    }
}
