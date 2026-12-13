use std::time::Duration;

use rust_decimal::Decimal;

use crate::metrics::Derived;

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);
const ZERO_AT_SLA_MULTIPLE: u64 = 4;

// 100 while the last sync is no older than the SLA, then a straight line down to 0 at four times the SLA. A zero SLA
// cannot be scaled, so the result is None.
pub fn freshness(age: Duration, sla: Duration) -> Derived {
    let sla_secs = sla.as_secs();
    if sla_secs == 0 {
        return Derived::None;
    }
    let age_secs = age.as_secs();
    let zero_at = sla_secs.saturating_mul(ZERO_AT_SLA_MULTIPLE);
    if age_secs <= sla_secs {
        return Derived::Value(PERCENT);
    }
    if age_secs >= zero_at {
        return Derived::Value(Decimal::ZERO);
    }
    let remaining = Decimal::from(zero_at - age_secs);
    let span = Decimal::from(zero_at - sla_secs);
    Derived::Value(remaining / span * PERCENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SLA: Duration = Duration::from_secs(1_800);

    fn value(age_secs: u64) -> Decimal {
        freshness(Duration::from_secs(age_secs), SLA).value().unwrap()
    }

    #[test]
    fn within_the_sla_is_fully_fresh() {
        assert_eq!(value(0), PERCENT);
        assert_eq!(value(1_800), PERCENT);
    }

    #[test]
    fn it_falls_linearly_after_the_sla() {
        // 2.5 SLA is halfway between 1 SLA (100) and 4 SLA (0)
        assert_eq!(value(4_500), "50".parse::<Decimal>().unwrap());
        assert_eq!(value(3_600).round_dp(2), "66.67".parse::<Decimal>().unwrap());
        assert_eq!(value(6_300).round_dp(2), "16.67".parse::<Decimal>().unwrap());
    }

    #[test]
    fn it_reaches_zero_at_four_times_the_sla_and_stays_there() {
        assert_eq!(value(7_200), Decimal::ZERO);
        assert_eq!(value(100_000), Decimal::ZERO);
    }

    #[test]
    fn the_slope_scales_with_the_sla_of_the_tier() {
        let six_hours = Duration::from_secs(21_600);
        let age = Duration::from_secs(21_600 * 5 / 2);

        assert_eq!(freshness(age, six_hours), Derived::Value("50".parse().unwrap()));
    }

    #[test]
    fn a_zero_sla_has_no_freshness() {
        assert_eq!(freshness(Duration::from_secs(10), Duration::ZERO), Derived::None);
    }
}
