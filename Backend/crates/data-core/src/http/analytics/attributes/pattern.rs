// Winning Pattern (ADR 0014): the Top Creatives of one App by a Ranking Metric, and how much more often each Creative
// Attribute value shows up among them than among all candidates. Descriptive only: no test of significance, so callers
// always show both counts.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use rust_decimal::Decimal;
use sqlx::types::Uuid;

use super::{Tally, Traits, UNKNOWN, Unit};
use crate::metrics::{self, Derived, Reading};

// Below this many candidates a quarter is one or two Creatives: too few to call anything a pattern.
pub const MIN_CANDIDATES: usize = 8;
// A typical value appears at least 1.2 times as often among the Top Creatives as among all, in at least two of them.
const TYPICAL_MIN_INDEX: Decimal = Decimal::from_parts(12, 0, 0, false, 1);
const TYPICAL_MIN_TOP: usize = 2;
const QUARTILES: [Decimal; 3] = [
    Decimal::from_parts(25, 0, 0, false, 2),
    Decimal::from_parts(5, 0, 0, false, 1),
    Decimal::from_parts(75, 0, 0, false, 2),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ranking {
    Roas,
    Spend,
    Ipm,
    Ctr,
    HookRate,
}

#[derive(Debug, Clone)]
pub struct Candidate {
    pub creative_id: Uuid,
    pub tally: Tally,
    pub metric: Decimal,
}

impl Ranking {
    // Pending and not defined both leave the Creative out: a ROAS Adjust has not sent yet ranks nowhere.
    fn of(self, tally: &Tally) -> Option<Decimal> {
        match self {
            Self::Roas => tally.roas().value(),
            Self::Spend => Some(tally.spend()),
            Self::Ipm => tally.ipm().value(),
            Self::Ctr => tally.ctr().value(),
            Self::HookRate => tally.hook_rate().value(),
        }
    }
}

// The candidates, best first: the units of each Creative summed over every Ad Platform given, kept when they spent at
// least `min_spend` and have a Ranking Metric. Ties go to the higher Spend, then the lower id, so the order is stable.
pub fn rank(units: &[Unit], ranking: Ranking, min_spend: Decimal) -> Vec<Candidate> {
    let mut creatives: BTreeMap<Uuid, Tally> = BTreeMap::new();
    for unit in units {
        creatives.entry(unit.creative_id).or_default().add(unit);
    }
    let mut candidates: Vec<Candidate> = creatives
        .into_iter()
        .filter(|(_, tally)| tally.spend() >= min_spend)
        .filter_map(|(creative_id, tally)| {
            ranking.of(&tally).map(|metric| Candidate {
                creative_id,
                tally,
                metric,
            })
        })
        .collect();
    candidates.sort_by(|left, right| {
        right
            .metric
            .cmp(&left.metric)
            .then_with(|| right.tally.spend().cmp(&left.tally.spend()))
            .then_with(|| left.creative_id.cmp(&right.creative_id))
    });
    candidates
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Ready,
    TooFewCandidates,
}

#[derive(Debug, Clone)]
pub struct ValueSplit {
    pub value: String,
    pub top_count: usize,
    pub all_count: usize,
    pub top_share: Derived,
    pub all_share: Derived,
    pub index: Derived,
    pub top: Tally,
}

#[derive(Debug, Clone)]
pub struct AttributeSplit {
    pub attribute: &'static str,
    pub typical: Option<String>,
    pub values: Vec<ValueSplit>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Spread {
    pub creatives: usize,
    pub p25: Option<Decimal>,
    pub median: Option<Decimal>,
    pub p75: Option<Decimal>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HookTiming {
    pub top: Spread,
    pub all: Spread,
}

#[derive(Debug, Clone)]
pub struct Pattern {
    pub outcome: Outcome,
    pub candidates: usize,
    pub top_n: usize,
    pub attributes: Vec<AttributeSplit>,
    pub hook_timing: HookTiming,
}

// `candidates` come best first, as `rank` gives them; the Top Creatives are the first ceil(n / 4).
pub fn pattern(candidates: &[Candidate], traits: &Traits, attributes: &[&'static str]) -> Pattern {
    let n = candidates.len();
    if n < MIN_CANDIDATES {
        return Pattern {
            outcome: Outcome::TooFewCandidates,
            candidates: n,
            top_n: 0,
            attributes: Vec::new(),
            hook_timing: HookTiming::default(),
        };
    }
    let top_n = n.div_ceil(4);
    let top = &candidates[..top_n];
    Pattern {
        outcome: Outcome::Ready,
        candidates: n,
        top_n,
        attributes: attributes
            .iter()
            .map(|&attribute| split(attribute, candidates, top, traits))
            .collect(),
        hook_timing: HookTiming {
            top: spread(top, traits),
            all: spread(candidates, traits),
        },
    }
}

#[derive(Default)]
struct Counts {
    top: usize,
    all: usize,
    tally: Tally,
}

fn split(attribute: &'static str, all: &[Candidate], top: &[Candidate], traits: &Traits) -> AttributeSplit {
    let mut counts: BTreeMap<&str, Counts> = BTreeMap::new();
    for candidate in all {
        counts
            .entry(traits.value(candidate.creative_id, attribute))
            .or_default()
            .all += 1;
    }
    for candidate in top {
        let entry = counts
            .entry(traits.value(candidate.creative_id, attribute))
            .or_default();
        entry.top += 1;
        entry.tally.absorb(&candidate.tally);
    }
    let count = |value: usize| Reading::Known(Decimal::from(value));
    let mut values: Vec<ValueSplit> = counts
        .into_iter()
        .map(|(value, counts)| {
            let top_share = metrics::share(count(counts.top), count(top.len()));
            let all_share = metrics::share(count(counts.all), count(all.len()));
            let index = match (top_share, all_share) {
                (Derived::Value(group), Derived::Value(base)) => {
                    metrics::share_index(Reading::Known(group), Reading::Known(base))
                }
                _ => Derived::None,
            };
            ValueSplit {
                value: value.to_owned(),
                top_count: counts.top,
                all_count: counts.all,
                top_share,
                all_share,
                index,
                top: counts.tally,
            }
        })
        .collect();
    values.sort_by(standing);
    let typical = values
        .iter()
        .find(|value| {
            value.value != UNKNOWN
                && value.top_count >= TYPICAL_MIN_TOP
                && value.index.value().is_some_and(|index| index >= TYPICAL_MIN_INDEX)
        })
        .map(|value| value.value.clone());
    AttributeSplit {
        attribute,
        typical,
        values,
    }
}

// unknown last, then the highest top_share, then the highest index, then the most candidates, then by name.
fn standing(left: &ValueSplit, right: &ValueSplit) -> Ordering {
    let number = |derived: Derived| derived.value().unwrap_or(Decimal::ZERO);
    (left.value == UNKNOWN)
        .cmp(&(right.value == UNKNOWN))
        .then_with(|| number(right.top_share).cmp(&number(left.top_share)))
        .then_with(|| number(right.index).cmp(&number(left.index)))
        .then_with(|| right.all_count.cmp(&left.all_count))
        .then_with(|| left.value.cmp(&right.value))
}

fn spread(candidates: &[Candidate], traits: &Traits) -> Spread {
    let seconds: Vec<Decimal> = candidates
        .iter()
        .filter_map(|candidate| traits.hook_seconds(candidate.creative_id))
        .collect();
    let [p25, median, p75] = QUARTILES.map(|q| metrics::quantile(&seconds, q));
    Spread {
        creatives: seconds.len(),
        p25,
        median,
        p75,
    }
}

#[cfg(test)]
mod tests {
    use super::super::UNKNOWN;
    use super::super::tests::{d, id, reading, unit, video};
    use super::*;
    use crate::eval::lift::AttributeSource;

    fn ids(candidates: &[Candidate]) -> Vec<Uuid> {
        candidates.iter().map(|candidate| candidate.creative_id).collect()
    }

    #[test]
    fn candidates_sum_every_ad_platform_and_need_the_minimum_spend_and_a_known_metric() {
        let units = [
            unit(1, "60", 10_000, 100, Some((10, "90"))),
            unit(1, "60", 10_000, 100, Some((10, "90"))),
            unit(2, "300", 10_000, 100, Some((10, "300"))),
            unit(3, "99", 10_000, 100, Some((10, "500"))),
            unit(4, "500", 10_000, 100, None),
        ];
        let ranked = rank(&units, Ranking::Roas, d("100"));
        assert_eq!(ids(&ranked), [id(1), id(2)], "3 spent under 100, 4 has no ROAS yet");
        assert_eq!(ranked[0].metric, d("1.5"), "180 over the 120 of both units");
        assert_eq!(ranked[0].tally.spend(), d("120"));

        let by_spend = rank(&units, Ranking::Spend, d("100"));
        assert_eq!(ids(&by_spend), [id(4), id(2), id(1)]);
    }

    #[test]
    fn ties_go_to_the_higher_spend_then_the_lower_id() {
        let units = [
            unit(3, "200", 10_000, 100, Some((10, "200"))),
            unit(2, "100", 10_000, 100, Some((10, "100"))),
            unit(1, "100", 10_000, 100, Some((10, "100"))),
        ];
        assert_eq!(ids(&rank(&units, Ranking::Roas, d("0"))), [id(3), id(1), id(2)]);
    }

    #[test]
    fn hook_rate_ranks_video_creatives_only() {
        let units = [
            video(unit(1, "100", 10_000, 100, None), 2_000),
            video(unit(2, "100", 10_000, 100, None), 3_000),
            unit(3, "100", 10_000, 100, None),
        ];
        let ranked = rank(&units, Ranking::HookRate, d("100"));
        assert_eq!(ids(&ranked), [id(2), id(1)]);
        assert_eq!(ranked[0].metric, d("30"));
        let by_ctr = rank(&units, Ranking::Ctr, d("100"));
        assert_eq!(by_ctr.len(), 3);
        assert_eq!(by_ctr[0].metric, d("0.01"));
        assert!(rank(&units, Ranking::Ipm, d("100")).is_empty(), "no Cohort, no IPM");
    }

    // Twelve Creatives ranked by Spend: 1 spends most. The Top Creatives are 1, 2 and 3.
    fn twelve() -> (Vec<Candidate>, Traits) {
        let units: Vec<Unit> = (1..=12u128)
            .map(|n| unit(n, &format!("{}", 1300 - 100 * n), 10_000, 100, Some((10, "100"))))
            .collect();
        let mut readings = Vec::new();
        for n in 1..=12u128 {
            readings.push((id(n), reading("format", "film", AttributeSource::Manual, "1")));
            let hook = match n {
                1 | 2 | 4 => Some("cliffhanger"),
                3 | 5..=8 => Some("conflict"),
                _ => None,
            };
            if let Some(hook) = hook {
                readings.push((id(n), reading("hook_type", hook, AttributeSource::Ai, "0.95")));
            }
            let seconds = match n {
                1 => Some("1"),
                2 => Some("2"),
                4 => Some("3"),
                5 => Some("4"),
                _ => None,
            };
            if let Some(seconds) = seconds {
                readings.push((id(n), reading("hook_seconds", seconds, AttributeSource::Naming, "0.95")));
            }
        }
        (rank(&units, Ranking::Spend, d("100")), Traits::from_readings(readings))
    }

    #[test]
    fn the_top_quarter_is_compared_with_every_candidate() {
        let (candidates, traits) = twelve();
        let found = pattern(&candidates, &traits, &["hook_type", "format"]);
        assert_eq!(found.outcome, Outcome::Ready);
        assert_eq!((found.candidates, found.top_n), (12, 3));

        let hook = &found.attributes[0];
        assert_eq!(hook.attribute, "hook_type");
        let values: Vec<&str> = hook.values.iter().map(|value| value.value.as_str()).collect();
        assert_eq!(
            values,
            ["cliffhanger", "conflict", UNKNOWN],
            "by top_share, unknown last"
        );
        let cliffhanger = &hook.values[0];
        assert_eq!((cliffhanger.top_count, cliffhanger.all_count), (2, 3));
        assert_eq!(cliffhanger.top_share, Derived::Value(d("2") / d("3")));
        assert_eq!(cliffhanger.all_share, Derived::Value(d("0.25")));
        assert_eq!(cliffhanger.index, Derived::Value(d("2.6666666666666666666666666668")));
        assert_eq!(cliffhanger.top.spend(), d("2300"), "Spend of the Top Creatives 1 and 2");
        assert_eq!(cliffhanger.top.roas(), Derived::Value(d("200") / d("2300")));
        assert_eq!(hook.typical.as_deref(), Some("cliffhanger"));

        let unknown = &hook.values[2];
        assert_eq!((unknown.top_count, unknown.all_count), (0, 4));
        assert_eq!(unknown.top.spend(), d("0"));
        assert_eq!(unknown.top.roas(), Derived::Pending);

        let format = &found.attributes[1];
        assert_eq!(format.values[0].index, Derived::Value(d("1")));
        assert_eq!(format.typical, None, "a value every Creative has does not stand out");
    }

    #[test]
    fn a_typical_value_needs_two_top_creatives_and_an_index_of_1_2() {
        let (candidates, traits) = twelve();
        let eight = &candidates[..8];
        let found = pattern(eight, &traits, &["hook_type"]);
        assert_eq!(found.top_n, 2);
        let hook = &found.attributes[0];
        // Top 1 and 2 are both cliffhanger: 1.0 against 3/8.
        assert_eq!(hook.typical.as_deref(), Some("cliffhanger"));

        let nine = &candidates[..9];
        let found = pattern(nine, &traits, &["hook_type"]);
        assert_eq!(found.top_n, 3, "ceil(9 / 4)");
        let conflict = found.attributes[0]
            .values
            .iter()
            .find(|value| value.value == "conflict")
            .unwrap();
        assert_eq!(conflict.top_count, 1, "one Top Creative is not a pattern");
    }

    #[test]
    fn hook_timing_compares_the_quartiles_of_the_top_with_all() {
        let (candidates, traits) = twelve();
        let found = pattern(&candidates, &traits, &[]);
        assert_eq!(
            found.hook_timing.top,
            Spread {
                creatives: 2,
                p25: Some(d("1.25")),
                median: Some(d("1.5")),
                p75: Some(d("1.75")),
            }
        );
        assert_eq!(
            found.hook_timing.all,
            Spread {
                creatives: 4,
                p25: Some(d("1.75")),
                median: Some(d("2.5")),
                p75: Some(d("3.25")),
            }
        );
    }

    #[test]
    fn fewer_than_eight_candidates_is_insufficient() {
        let (candidates, traits) = twelve();
        let found = pattern(&candidates[..7], &traits, &["hook_type"]);
        assert_eq!(found.outcome, Outcome::TooFewCandidates);
        assert_eq!((found.candidates, found.top_n), (7, 0));
        assert!(found.attributes.is_empty());
        assert_eq!(found.hook_timing, HookTiming::default());
    }
}
