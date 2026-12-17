use std::collections::BTreeMap;

use rust_decimal::{Decimal, RoundingStrategy};

use super::label::DailyPoint;
use super::score::{Direction, PeerGroupKey, percentile_ranks};

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);
const SCORE_WEIGHT: Decimal = Decimal::from_parts(50, 0, 0, false, 2);
const HEADROOM_WEIGHT: Decimal = Decimal::from_parts(30, 0, 0, false, 2);
const MOMENTUM_WEIGHT: Decimal = Decimal::from_parts(20, 0, 0, false, 2);
const MOMENTUM_DAYS: usize = 3;
const DECIMALS: u32 = 2;

// Headroom of every subject: 100 minus the percent rank of its window Spend inside its own Peer Group, so the subject
// that spends least has the most room and a group where everyone spends the same sits at 50. A group in which fewer
// than five subjects have a Spend ranks nobody. `keys` and `spends` are in the same order; so is the result.
pub fn headroom(keys: &[&PeerGroupKey], spends: &[Option<Decimal>]) -> Vec<Option<Decimal>> {
    let mut groups: BTreeMap<&PeerGroupKey, Vec<usize>> = BTreeMap::new();
    for (index, key) in keys.iter().enumerate() {
        groups.entry(*key).or_default().push(index);
    }
    let mut result = vec![None; spends.len()];
    for members in groups.values() {
        let values: Vec<Option<Decimal>> = members
            .iter()
            .map(|index| spends.get(*index).copied().flatten())
            .collect();
        let ranks = percentile_ranks(&values, Direction::LowerIsBetter);
        for (index, rank) in members.iter().zip(ranks) {
            if let Some(slot) = result.get_mut(*index) {
                *slot = rank;
            }
        }
    }
    result
}

// 100 times the share of the last three days on which ROAS did not fall from the day before. A day without a ROAS on
// either side of the comparison does not count, so a campaign with no recent figures has no momentum rather than a
// guessed one.
pub fn momentum(daily: &[DailyPoint]) -> Decimal {
    let Some(start) = daily.len().checked_sub(MOMENTUM_DAYS + 1) else {
        return Decimal::ZERO;
    };
    let Some(days) = daily.get(start..) else {
        return Decimal::ZERO;
    };
    let steady = days
        .windows(2)
        .filter(|pair| match (pair[0].roas.value(), pair[1].roas.value()) {
            (Some(before), Some(after)) => after >= before,
            _ => false,
        })
        .count();
    PERCENT * Decimal::from(steady) / Decimal::from(MOMENTUM_DAYS)
}

// Opportunity (0-100, two decimals): how worth it is to push more budget into a subject. Half of it is the Score, three
// tenths is spare room in the Peer Group and two tenths is the recent ROAS trend. Fatigued has no momentum
// by definition. No Score or no Headroom means no Opportunity, never a partial one.
pub fn opportunity(
    score: Option<Decimal>,
    headroom: Option<Decimal>,
    daily: &[DailyPoint],
    fatigued: bool,
) -> Option<Decimal> {
    let score = score?;
    let headroom = headroom?;
    let momentum = if fatigued { Decimal::ZERO } else { momentum(daily) };
    let total = SCORE_WEIGHT * score + HEADROOM_WEIGHT * headroom + MOMENTUM_WEIGHT * momentum;
    Some(
        total
            .clamp(Decimal::ZERO, PERCENT)
            .round_dp_with_strategy(DECIMALS, RoundingStrategy::MidpointAwayFromZero),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::eval::score::{CohortAge, Level, Os};
    use crate::metrics::{Derived, Reading};

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn key(platform: &str) -> PeerGroupKey {
        PeerGroupKey {
            app_id: "app".to_owned(),
            os: Os::Android,
            platform_code: platform.to_owned(),
            cohort_age: CohortAge::D7,
            level: Level::Campaign,
        }
    }

    fn series(roas: &[Option<&str>]) -> Vec<DailyPoint> {
        roas.iter()
            .map(|value| DailyPoint {
                roas: value.map_or(Derived::None, |text| Derived::Value(d(text))),
                ipm: Derived::None,
                spend_usd: Reading::ZERO,
            })
            .collect()
    }

    #[test]
    fn the_least_spending_subject_has_the_most_headroom() {
        let meta = key("meta");
        let keys = vec![&meta; 5];
        let spends: Vec<Option<Decimal>> = ["100", "200", "300", "400", "500"]
            .iter()
            .map(|text| Some(d(text)))
            .collect();

        let ranks = headroom(&keys, &spends);

        let shown: Vec<String> = ranks.iter().map(|rank| rank.unwrap().normalize().to_string()).collect();
        assert_eq!(shown, ["100", "75", "50", "25", "0"]);
    }

    #[test]
    fn headroom_is_ranked_inside_each_peer_group() {
        let meta = key("meta");
        let tiktok = key("tiktok");
        let mut keys = vec![&meta; 5];
        keys.extend(vec![&tiktok; 2]);
        let spends: Vec<Option<Decimal>> = (1..=7).map(|value| Some(Decimal::from(value))).collect();

        let ranks = headroom(&keys, &spends);

        assert!(ranks[..5].iter().all(Option::is_some));
        assert!(ranks[5..].iter().all(Option::is_none));
    }

    #[test]
    fn momentum_counts_the_last_three_days_that_did_not_fall() {
        let rising = series(&[Some("0.5"), Some("0.6"), Some("0.7"), Some("0.8")]);
        let mixed = series(&[Some("0.5"), Some("0.6"), Some("0.4"), Some("0.3")]);
        let falling = series(&[Some("0.9"), Some("0.8"), Some("0.7"), Some("0.6")]);

        assert_eq!(momentum(&rising), d("100"));
        assert_eq!(momentum(&falling), d("0"));
        assert_eq!(momentum(&mixed).round_dp(2), d("33.33"));
    }

    #[test]
    fn momentum_only_reads_the_last_days_and_needs_figures() {
        let old_drop = series(&[Some("0.9"), Some("0.1"), Some("0.2"), Some("0.3"), Some("0.4")]);
        let gap = series(&[Some("0.2"), None, Some("0.3"), Some("0.4")]);

        assert_eq!(momentum(&old_drop), d("100"));
        assert_eq!(momentum(&gap).round_dp(2), d("33.33"));
        assert_eq!(momentum(&series(&[Some("0.5"), Some("0.6")])), d("0"));
    }

    #[test]
    fn opportunity_is_half_score_three_tenths_headroom_two_tenths_momentum() {
        let rising = series(&[Some("0.5"), Some("0.6"), Some("0.7"), Some("0.8")]);

        // 0.5 x 80 + 0.3 x 60 + 0.2 x 100
        assert_eq!(opportunity(Some(d("80")), Some(d("60")), &rising, false), Some(d("78")));
        // 0.5 x 72.5 + 0.3 x 33.33 + 0.2 x 66.67 = 36.25 + 9.999 + 13.334
        let mixed = series(&[Some("0.5"), Some("0.6"), Some("0.7"), Some("0.65"), Some("0.7")]);
        assert_eq!(
            opportunity(Some(d("72.5")), Some(d("33.33")), &mixed, false),
            Some(d("59.58"))
        );
    }

    #[test]
    fn a_fatigued_subject_has_no_momentum() {
        let rising = series(&[Some("0.5"), Some("0.6"), Some("0.7"), Some("0.8")]);

        assert_eq!(opportunity(Some(d("80")), Some(d("60")), &rising, true), Some(d("58")));
    }

    #[test]
    fn without_a_score_or_headroom_there_is_no_opportunity() {
        let rising = series(&[Some("0.5"), Some("0.6"), Some("0.7"), Some("0.8")]);

        assert_eq!(opportunity(None, Some(d("60")), &rising, false), None);
        assert_eq!(opportunity(Some(d("80")), None, &rising, false), None);
    }
}
