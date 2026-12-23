use std::time::Duration;

const MINUTE: u64 = 60;
const HOUR: u64 = 60 * MINUTE;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Tier {
    Hot,
    Stabilization,
    CohortMaturity,
}

impl Tier {
    // Tier of a reporting date that is `days_ago` days before today (T-0 is today): Hot is T-0..T-7, Stabilization
    // is T-8..T-30 and everything older is Cohort Maturity.
    pub fn for_days_ago(days_ago: u32) -> Self {
        match days_ago {
            0..=7 => Self::Hot,
            8..=30 => Self::Stabilization,
            _ => Self::CohortMaturity,
        }
    }
}

// How old the last successful sync of a tier may be before Freshness starts to fall. The defaults are the values
// of the spec and every caller uses them: no configuration is read for these SLAs yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SlaConfig {
    pub hot: Duration,
    pub stabilization: Duration,
    pub cohort_maturity: Duration,
}

impl SlaConfig {
    pub const DEFAULT: Self = Self {
        hot: Duration::from_secs(30 * MINUTE),
        stabilization: Duration::from_secs(6 * HOUR),
        cohort_maturity: Duration::from_secs(26 * HOUR),
    };

    pub fn for_tier(&self, tier: Tier) -> Duration {
        match tier {
            Tier::Hot => self.hot,
            Tier::Stabilization => self.stabilization,
            Tier::CohortMaturity => self.cohort_maturity,
        }
    }
}

impl Default for SlaConfig {
    fn default() -> Self {
        Self::DEFAULT
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_slas_are_thirty_minutes_six_hours_and_twenty_six_hours() {
        let config = SlaConfig::default();

        assert_eq!(config.for_tier(Tier::Hot), Duration::from_secs(1_800));
        assert_eq!(config.for_tier(Tier::Stabilization), Duration::from_secs(21_600));
        assert_eq!(config.for_tier(Tier::CohortMaturity), Duration::from_secs(93_600));
    }

    #[test]
    fn a_custom_config_is_read_per_tier() {
        let config = SlaConfig {
            hot: Duration::from_secs(60),
            ..SlaConfig::DEFAULT
        };

        assert_eq!(config.for_tier(Tier::Hot), Duration::from_secs(60));
        assert_eq!(config.for_tier(Tier::Stabilization), SlaConfig::DEFAULT.stabilization);
    }

    #[test]
    fn tiers_follow_the_lookback_windows() {
        assert_eq!(Tier::for_days_ago(0), Tier::Hot);
        assert_eq!(Tier::for_days_ago(7), Tier::Hot);
        assert_eq!(Tier::for_days_ago(8), Tier::Stabilization);
        assert_eq!(Tier::for_days_ago(30), Tier::Stabilization);
        assert_eq!(Tier::for_days_ago(31), Tier::CohortMaturity);
        assert_eq!(Tier::for_days_ago(60), Tier::CohortMaturity);
    }
}
