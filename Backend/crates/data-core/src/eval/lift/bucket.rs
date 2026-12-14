// hook_seconds is a number, and a number has no "Creatives with the same value" worth comparing at every second, so
// Lift groups it into these bands (spec 7.7). The band is the stored value of lift_results.value. [Builder call]
pub fn hook_seconds_bucket(raw: &str) -> Option<&'static str> {
    let seconds: f64 = raw.trim().parse().ok()?;
    if !seconds.is_finite() || seconds < 0.0 {
        return None;
    }
    Some(if seconds < 3.0 {
        "0-3"
    } else if seconds < 6.0 {
        "3-6"
    } else if seconds < 10.0 {
        "6-10"
    } else {
        "10+"
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seconds_fall_into_half_open_bands() {
        assert_eq!(hook_seconds_bucket("0"), Some("0-3"));
        assert_eq!(hook_seconds_bucket("2.9"), Some("0-3"));
        assert_eq!(hook_seconds_bucket("3"), Some("3-6"));
        assert_eq!(hook_seconds_bucket("5"), Some("3-6"));
        assert_eq!(hook_seconds_bucket("6"), Some("6-10"));
        assert_eq!(hook_seconds_bucket("10"), Some("10+"));
        assert_eq!(hook_seconds_bucket("45"), Some("10+"));
    }

    #[test]
    fn a_value_that_is_not_a_number_has_no_band() {
        assert_eq!(hook_seconds_bucket("fast"), None);
        assert_eq!(hook_seconds_bucket(""), None);
        assert_eq!(hook_seconds_bucket("-1"), None);
        assert_eq!(hook_seconds_bucket("NaN"), None);
    }
}
