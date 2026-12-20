use rust_decimal::Decimal;

// Codes stored in anomaly_holds.rule and shown by the Data Health screen (the Frontend translates them by code).
pub const SPEND_SPIKE: &str = "SPEND_SPIKE";
pub const LINK_CLICK_DROP: &str = "LINK_CLICK_DROP";
pub const INSTALL_DROP: &str = "INSTALL_DROP";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Rule {
    SpendSpike,
    LinkClickDrop,
    InstallDrop,
}

impl Rule {
    pub fn code(self) -> &'static str {
        match self {
            Self::SpendSpike => SPEND_SPIKE,
            Self::LinkClickDrop => LINK_CLICK_DROP,
            Self::InstallDrop => INSTALL_DROP,
        }
    }

    pub fn parse(code: &str) -> Option<Self> {
        match code {
            SPEND_SPIKE => Some(Self::SpendSpike),
            LINK_CLICK_DROP => Some(Self::LinkClickDrop),
            INSTALL_DROP => Some(Self::InstallDrop),
            _ => None,
        }
    }
}

// Thresholds of FR-ING-08. The ratios come from the spec; the floors and the history rules are the Builder's choice
// that keeps a quiet hour of a small account from holding a batch, and are meant to be tuned from Data Health use.
#[derive(Debug, Clone, PartialEq)]
pub struct AnomalyConfig {
    // Spend of a Reporting Hour above this multiple of its 7 day same-hour average is a spike (3 means 300%).
    pub spike_ratio: Decimal,
    // A spike below this Spend in USD is noise, whatever the ratio.
    pub min_spike_spend_usd: Decimal,
    // Link Clicks or Installs that fall by more than this share against the average are a drop (0.8 means 80%).
    pub drop_ratio: Decimal,
    pub min_baseline_link_clicks: Decimal,
    pub min_baseline_installs: Decimal,
    // Days the average runs over, counted back from the day before the Reporting Date.
    pub history_days: u32,
    // Fewer synced days than this and there is no baseline, so nothing can be held (a new Ad Account).
    pub min_history_days: usize,
    // Two readings of the same hour within this relative gap are the same number (the next pull "is consistent").
    pub consistency_tolerance: Decimal,
    // false (default): a suspicious hour is written as its source returned it and only raises an alert. true: the
    // hour is held out of the facts until an operator releases it (the former behaviour, kept behind a flag).
    pub blocking: bool,
}

impl Default for AnomalyConfig {
    fn default() -> Self {
        Self {
            spike_ratio: Decimal::from(3),
            min_spike_spend_usd: Decimal::from(10),
            drop_ratio: Decimal::new(8, 1),
            min_baseline_link_clicks: Decimal::from(100),
            min_baseline_installs: Decimal::from(10),
            history_days: 7,
            min_history_days: 3,
            consistency_tolerance: Decimal::new(5, 2),
            blocking: false,
        }
    }
}

// What one Reporting Hour of one Ad Account holds once the batch is applied.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HourTotals {
    pub spend_usd: Decimal,
    pub link_clicks: i64,
    // None when the Ad Platform reports no install at all for the hour (Google, TikTok): there is nothing to compare.
    pub installs: Option<i64>,
}

// The same Reporting Hour on one earlier day whose watermark is ok.
pub type DayTotals = HourTotals;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Baseline {
    pub days: usize,
    pub spend_usd: Decimal,
    pub link_clicks: Decimal,
    pub installs: Option<Decimal>,
}

impl Baseline {
    // The average of the same hour over the earlier days. None when fewer days than `min_days` were synced.
    pub fn from_days(days: &[DayTotals], min_days: usize) -> Option<Self> {
        if days.is_empty() || days.len() < min_days {
            return None;
        }
        let count = Decimal::from(days.len());
        let spend: Decimal = days.iter().map(|day| day.spend_usd).sum();
        let clicks: Decimal = days.iter().map(|day| Decimal::from(day.link_clicks)).sum();
        let install_days: Vec<i64> = days.iter().filter_map(|day| day.installs).collect();
        let installs = if install_days.len() >= min_days {
            let total: Decimal = install_days.iter().map(|value| Decimal::from(*value)).sum();
            Some(total / Decimal::from(install_days.len()))
        } else {
            None
        };
        Some(Self {
            days: days.len(),
            spend_usd: spend / count,
            link_clicks: clicks / count,
            installs,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Finding {
    pub rule: Rule,
    pub observed: Decimal,
    pub baseline: Decimal,
}

const FINDING_SCALE: u32 = 4;

// FR-ING-08 on one Reporting Hour. A spike is judged on any reading, because a partial hour can only be lower than the
// final one. A drop is judged only on an hour that had ended when the payload was fetched (`hour_complete`), and only
// while Spend still flows: an Ad Account whose delivery stopped is a pause, not broken tracking.
pub fn evaluate(
    config: &AnomalyConfig,
    observed: &HourTotals,
    baseline: &Baseline,
    hour_complete: bool,
) -> Vec<Finding> {
    let mut findings = Vec::new();
    let spike_limit = baseline.spend_usd.checked_mul(config.spike_ratio);
    if baseline.spend_usd > Decimal::ZERO
        && observed.spend_usd >= config.min_spike_spend_usd
        && spike_limit.is_some_and(|limit| observed.spend_usd > limit)
    {
        findings.push(Finding {
            rule: Rule::SpendSpike,
            observed: observed.spend_usd.round_dp(FINDING_SCALE),
            baseline: baseline.spend_usd.round_dp(FINDING_SCALE),
        });
    }
    if !hour_complete {
        return findings;
    }
    let keep = Decimal::ONE - config.drop_ratio;
    let spend_flowing = observed.spend_usd >= baseline.spend_usd * keep;
    if !spend_flowing {
        return findings;
    }
    let clicks = Decimal::from(observed.link_clicks);
    if baseline.link_clicks >= config.min_baseline_link_clicks && clicks < baseline.link_clicks * keep {
        findings.push(Finding {
            rule: Rule::LinkClickDrop,
            observed: clicks.round_dp(FINDING_SCALE),
            baseline: baseline.link_clicks.round_dp(FINDING_SCALE),
        });
    }
    if let (Some(average), Some(installs)) = (baseline.installs, observed.installs) {
        let installs = Decimal::from(installs);
        if average >= config.min_baseline_installs && installs < average * keep {
            findings.push(Finding {
                rule: Rule::InstallDrop,
                observed: installs.round_dp(FINDING_SCALE),
                baseline: average.round_dp(FINDING_SCALE),
            });
        }
    }
    findings
}

// Whether `observed` repeats what an earlier hold recorded: the later pull of the same hour reported the same number,
// so the figure is real and the hold is not needed.
pub fn is_consistent(config: &AnomalyConfig, held_observed: Decimal, observed: Decimal) -> bool {
    let gap = (observed - held_observed).abs();
    gap <= held_observed.abs() * config.consistency_tolerance
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn day(spend: &str, clicks: i64, installs: Option<i64>) -> DayTotals {
        DayTotals {
            spend_usd: d(spend),
            link_clicks: clicks,
            installs,
        }
    }

    fn steady_week() -> Baseline {
        let days: Vec<DayTotals> = (0..7).map(|_| day("100", 400, Some(40))).collect();
        Baseline::from_days(&days, 3).unwrap()
    }

    fn hour(spend: &str, clicks: i64, installs: Option<i64>) -> HourTotals {
        HourTotals {
            spend_usd: d(spend),
            link_clicks: clicks,
            installs,
        }
    }

    fn rules(findings: &[Finding]) -> Vec<Rule> {
        findings.iter().map(|finding| finding.rule).collect()
    }

    #[test]
    fn baseline_is_the_average_of_the_synced_days() {
        let days = [
            day("60", 100, Some(10)),
            day("100", 200, Some(20)),
            day("140", 300, None),
        ];
        let baseline = Baseline::from_days(&days, 3).unwrap();
        assert_eq!(baseline.days, 3);
        assert_eq!(baseline.spend_usd, d("100"));
        assert_eq!(baseline.link_clicks, d("200"));
        assert_eq!(
            baseline.installs, None,
            "only two days reported installs, fewer than the minimum"
        );
    }

    #[test]
    fn too_few_days_give_no_baseline() {
        assert_eq!(Baseline::from_days(&[], 3), None);
        assert_eq!(Baseline::from_days(&[day("1", 1, None), day("1", 1, None)], 3), None);
    }

    #[test]
    fn spend_above_three_times_the_average_is_a_spike() {
        let config = AnomalyConfig::default();
        let spike = evaluate(&config, &hour("301", 400, Some(40)), &steady_week(), true);
        assert_eq!(rules(&spike), vec![Rule::SpendSpike]);
        assert_eq!(spike[0].observed, d("301"));
        assert_eq!(spike[0].baseline, d("100"));
    }

    #[test]
    fn spend_of_exactly_three_times_the_average_is_not_above_it() {
        let config = AnomalyConfig::default();
        assert!(evaluate(&config, &hour("300", 400, Some(40)), &steady_week(), true).is_empty());
    }

    #[test]
    fn a_spike_below_the_spend_floor_is_noise() {
        let config = AnomalyConfig::default();
        let days: Vec<DayTotals> = (0..7).map(|_| day("1", 10, None)).collect();
        let baseline = Baseline::from_days(&days, 3).unwrap();
        assert!(evaluate(&config, &hour("9", 10, None), &baseline, true).is_empty());
        assert_eq!(
            rules(&evaluate(&config, &hour("10", 10, None), &baseline, true)),
            vec![Rule::SpendSpike]
        );
    }

    #[test]
    fn a_zero_average_has_no_ratio_to_exceed() {
        let config = AnomalyConfig::default();
        let days: Vec<DayTotals> = (0..7).map(|_| day("0", 0, None)).collect();
        let baseline = Baseline::from_days(&days, 3).unwrap();
        assert!(evaluate(&config, &hour("500", 0, None), &baseline, true).is_empty());
    }

    #[test]
    fn link_clicks_falling_more_than_eighty_percent_while_spend_flows_is_a_drop() {
        let config = AnomalyConfig::default();
        let drop = evaluate(&config, &hour("100", 79, Some(40)), &steady_week(), true);
        assert_eq!(rules(&drop), vec![Rule::LinkClickDrop]);
        assert_eq!(drop[0].observed, d("79"));
        assert_eq!(drop[0].baseline, d("400"));
        assert!(evaluate(&config, &hour("100", 80, Some(40)), &steady_week(), true).is_empty());
    }

    #[test]
    fn installs_falling_more_than_eighty_percent_is_a_drop() {
        let config = AnomalyConfig::default();
        let drop = evaluate(&config, &hour("100", 400, Some(7)), &steady_week(), true);
        assert_eq!(rules(&drop), vec![Rule::InstallDrop]);
        assert!(evaluate(&config, &hour("100", 400, Some(8)), &steady_week(), true).is_empty());
        assert!(
            evaluate(&config, &hour("100", 400, None), &steady_week(), true).is_empty(),
            "a platform that reports no installs for the hour cannot drop"
        );
    }

    #[test]
    fn a_drop_with_spend_also_collapsed_is_a_pause_not_an_anomaly() {
        let config = AnomalyConfig::default();
        assert!(evaluate(&config, &hour("5", 3, Some(0)), &steady_week(), true).is_empty());
    }

    #[test]
    fn an_hour_still_running_cannot_drop() {
        let config = AnomalyConfig::default();
        assert!(evaluate(&config, &hour("100", 10, Some(1)), &steady_week(), false).is_empty());
        assert_eq!(
            rules(&evaluate(&config, &hour("400", 10, Some(1)), &steady_week(), false)),
            vec![Rule::SpendSpike],
            "a spike is judged on a partial hour too"
        );
    }

    #[test]
    fn a_small_baseline_cannot_drop() {
        let config = AnomalyConfig::default();
        let days: Vec<DayTotals> = (0..7).map(|_| day("100", 50, Some(5))).collect();
        let baseline = Baseline::from_days(&days, 3).unwrap();
        assert!(evaluate(&config, &hour("100", 0, Some(0)), &baseline, true).is_empty());
    }

    #[test]
    fn two_readings_within_the_tolerance_are_consistent() {
        let config = AnomalyConfig::default();
        assert!(is_consistent(&config, d("1000"), d("1049")));
        assert!(is_consistent(&config, d("1000"), d("951")));
        assert!(!is_consistent(&config, d("1000"), d("1100")));
        assert!(is_consistent(&config, d("0"), d("0")));
        assert!(!is_consistent(&config, d("0"), d("1")));
    }

    #[test]
    fn rule_codes_round_trip() {
        for rule in [Rule::SpendSpike, Rule::LinkClickDrop, Rule::InstallDrop] {
            assert_eq!(Rule::parse(rule.code()), Some(rule));
        }
        assert_eq!(Rule::parse("spend_spike"), None);
    }
}
