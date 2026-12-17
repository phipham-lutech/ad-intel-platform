// hook_seconds is a number, and a number has no "Creatives with the same value" worth comparing at every second, so
// Lift and Attribute Performance group it into these bands (spec 7.7, Creative Attribute Intelligence 3B). The band is
// the stored value of lift_results.value and the value of a hook_seconds row. Most hooks land in the first 3 seconds,
// so those get a band per second. [Builder call]
pub fn hook_seconds_bucket(raw: &str) -> Option<&'static str> {
    let seconds: f64 = raw.trim().parse().ok()?;
    if !seconds.is_finite() || seconds < 0.0 {
        return None;
    }
    Some(if seconds < 1.0 {
        "0-1"
    } else if seconds < 2.0 {
        "1-2"
    } else if seconds < 3.0 {
        "2-3"
    } else if seconds < 5.0 {
        "3-5"
    } else {
        "5+"
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seconds_fall_into_half_open_bands() {
        assert_eq!(hook_seconds_bucket("0"), Some("0-1"));
        assert_eq!(hook_seconds_bucket("0.9"), Some("0-1"));
        assert_eq!(hook_seconds_bucket("1"), Some("1-2"));
        assert_eq!(hook_seconds_bucket("1.5"), Some("1-2"));
        assert_eq!(hook_seconds_bucket("2"), Some("2-3"));
        assert_eq!(hook_seconds_bucket("2.99"), Some("2-3"));
        assert_eq!(hook_seconds_bucket("3"), Some("3-5"));
        assert_eq!(hook_seconds_bucket("4.9"), Some("3-5"));
        assert_eq!(hook_seconds_bucket("5"), Some("5+"));
        assert_eq!(hook_seconds_bucket("45"), Some("5+"));
    }

    #[test]
    fn a_value_that_is_not_a_number_has_no_band() {
        assert_eq!(hook_seconds_bucket("fast"), None);
        assert_eq!(hook_seconds_bucket(""), None);
        assert_eq!(hook_seconds_bucket("-1"), None);
        assert_eq!(hook_seconds_bucket("NaN"), None);
    }
}
