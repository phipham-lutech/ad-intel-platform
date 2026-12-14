// The two-sided 95% normal quantile.
pub const WILSON_Z: f64 = 1.96;

// The Wilson score interval of a proportion of `successes` out of `n`. Unlike the plain normal interval it stays
// inside [0, 1] and does not collapse to a point at 0 or n, which is why a small sample does not look certain.
// None when n is 0: there is no proportion to bound.
pub fn wilson_interval(successes: u64, n: u64) -> Option<(f64, f64)> {
    if n == 0 || successes > n {
        return None;
    }
    let n_f = n as f64;
    let p = successes as f64 / n_f;
    let z2 = WILSON_Z * WILSON_Z;
    let denominator = 1.0 + z2 / n_f;
    let center = (p + z2 / (2.0 * n_f)) / denominator;
    let half = WILSON_Z * (p * (1.0 - p) / n_f + z2 / (4.0 * n_f * n_f)).sqrt() / denominator;
    // The bounds are exactly 0 and 1 at the extremes; rounding error must not put them outside.
    let low = if successes == 0 { 0.0 } else { (center - half).max(0.0) };
    let high = if successes == n { 1.0 } else { (center + half).min(1.0) };
    Some((low, high))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(actual: f64, expected: f64) {
        assert!((actual - expected).abs() < 1e-12, "{actual} is not {expected}");
    }

    #[test]
    fn matches_the_hand_computed_interval() {
        let (low, high) = wilson_interval(16, 40).unwrap();
        close(low, 0.263_481_106_124_013_6);
        close(high, 0.554_043_801_726_064_9);
    }

    #[test]
    fn stays_inside_zero_and_one_at_the_extremes() {
        let (low, high) = wilson_interval(0, 20).unwrap();
        assert_eq!(low, 0.0);
        close(high, 0.161_130_125_494_933_22);
        let (low, high) = wilson_interval(20, 20).unwrap();
        close(low, 0.838_869_874_505_066_7);
        assert_eq!(high, 1.0);
    }

    #[test]
    fn an_empty_sample_has_no_interval() {
        assert_eq!(wilson_interval(0, 0), None);
        assert_eq!(wilson_interval(3, 2), None);
    }

    #[test]
    fn a_larger_sample_gives_a_narrower_interval() {
        let (low_small, high_small) = wilson_interval(10, 50).unwrap();
        let (low_large, high_large) = wilson_interval(100, 500).unwrap();
        assert!(high_large - low_large < high_small - low_small);
    }
}
