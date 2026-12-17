use std::collections::{BTreeMap, BTreeSet};

use rust_decimal::Decimal;
use rust_decimal::prelude::FromPrimitive;

use super::basis::Basis;
use super::bucket::hook_seconds_bucket;
use super::wilson::wilson_interval;
use crate::eval::label::Label;
use crate::eval::score::{CohortAge, Os};

// Each side of a Lift row needs at least this many scored Creatives (spec 7.7). [Builder call]
pub const MIN_SIDE_SIZE: u64 = 20;

// An Attribute that is not manual is used only at or above this confidence (spec 7.7).
pub const MIN_ATTRIBUTE_CONFIDENCE: Decimal = Decimal::from_parts(9, 0, 0, false, 1);

const HOOK_SECONDS: &str = "hook_seconds";
// lift, ci_low and ci_high are numeric(12, 6): a bound that does not fit is reported as open instead.
const LIFT_COLUMN_MAX: f64 = 999_999.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttributeSource {
    Manual,
    Enrichment,
    Naming,
    Ai,
}

// One row of creative_attributes_effective: the winning source of one Attribute of one Creative.
#[derive(Debug, Clone, PartialEq)]
pub struct AttributeReading {
    pub attribute: String,
    pub value: String,
    pub source: AttributeSource,
    pub confidence: Decimal,
}

impl AttributeSource {
    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "manual" => Some(Self::Manual),
            "enrichment" => Some(Self::Enrichment),
            "naming" => Some(Self::Naming),
            "ai" => Some(Self::Ai),
            _ => None,
        }
    }
}

impl AttributeReading {
    // Trusted: set by hand, or at or above MIN_ATTRIBUTE_CONFIDENCE. Lift and Attribute Performance use no other value.
    pub fn is_usable(&self) -> bool {
        self.source == AttributeSource::Manual || self.confidence >= MIN_ATTRIBUTE_CONFIDENCE
    }

    // The value Lift and Attribute Performance group by: hook_seconds is a number and is banded; None when it cannot be.
    pub fn grouped_value(&self) -> Option<String> {
        if self.attribute == HOOK_SECONDS {
            hook_seconds_bucket(&self.value).map(str::to_owned)
        } else {
            Some(self.value.clone())
        }
    }
}

// One Creative Evaluation of the day, with the effective Attributes of the Creative. The unit of Evaluation is
// (Creative, App, OS, Ad Platform), so a Creative that runs on two OS has two samples.
#[derive(Debug, Clone, PartialEq)]
pub struct LiftSample {
    pub app_id: String,
    pub os: Os,
    pub platform_code: String,
    pub cohort_age: CohortAge,
    pub platform_only: bool,
    pub label: Label,
    // At most one reading per Attribute (the effective view guarantees it); a repeat is ignored.
    pub attributes: Vec<AttributeReading>,
}

// One row of lift_results, minus the computed_on date the store adds.
#[derive(Debug, Clone, PartialEq)]
pub struct LiftRow {
    pub basis: Basis,
    pub app_id: String,
    pub os: Os,
    pub platform_code: String,
    pub cohort_age: CohortAge,
    pub attribute: String,
    pub value: String,
    pub with_n: u32,
    pub without_n: u32,
    pub win_rate_with: Decimal,
    pub win_rate_without: Decimal,
    // None when Win_Rate(without) is 0: the ratio is undefined.
    pub lift: Option<Decimal>,
    pub ci_low: Option<Decimal>,
    // None when the upper bound is unbounded, that is when the Wilson lower bound of the "without" side is 0.
    pub ci_high: Option<Decimal>,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct GroupKey {
    basis: Basis,
    app_id: String,
    os: Os,
    platform_code: String,
    cohort_age: CohortAge,
    attribute: String,
}

#[derive(Debug, Default)]
struct Tally {
    scored: u64,
    wins: u64,
    by_value: BTreeMap<String, Count>,
}

#[derive(Debug, Default, Clone, Copy)]
struct Count {
    scored: u64,
    wins: u64,
}

// Win_Rate and Lift per Attribute value (spec 7.7), separately per basis, App, OS, Ad Platform and Cohort Age.
//
//   - A Creative counts when its Label is not learning. It wins on the basis it belongs to (see Basis).
//   - For one Attribute the population is the scored Creatives that have a usable value of it (manual, or confidence
//     at or above 0.9). A Creative without a usable value is on neither side: we do not know whether it has X.
//   - "With X" is the Creatives whose value is X, "without X" the rest of that population.
//   - A row exists only when both sides have at least MIN_SIDE_SIZE Creatives.
//
// The Lift interval is the ratio of the Wilson bounds of the two win rates: [low_with / high_without,
// high_with / low_without]. It is wide on purpose, so a small sample is never read as a sure thing.
pub fn compute_lift(samples: &[LiftSample]) -> Vec<LiftRow> {
    let mut groups: BTreeMap<GroupKey, Tally> = BTreeMap::new();
    for sample in samples.iter().filter(|sample| sample.label != Label::Learning) {
        let basis = Basis::of_evaluation(sample.platform_only);
        let win = basis.counts_as_win(sample.label);
        let mut seen = BTreeSet::new();
        for reading in sample.attributes.iter().filter(|reading| reading.is_usable()) {
            if !seen.insert(reading.attribute.as_str()) {
                continue;
            }
            let Some(value) = reading.grouped_value() else { continue };
            let key = GroupKey {
                basis,
                app_id: sample.app_id.clone(),
                os: sample.os,
                platform_code: sample.platform_code.clone(),
                cohort_age: sample.cohort_age,
                attribute: reading.attribute.clone(),
            };
            let tally = groups.entry(key).or_default();
            tally.scored += 1;
            tally.wins += u64::from(win);
            let count = tally.by_value.entry(value).or_default();
            count.scored += 1;
            count.wins += u64::from(win);
        }
    }

    let mut rows = Vec::new();
    for (key, tally) in &groups {
        for (value, with) in &tally.by_value {
            let without = Count {
                scored: tally.scored - with.scored,
                wins: tally.wins - with.wins,
            };
            if with.scored < MIN_SIDE_SIZE || without.scored < MIN_SIDE_SIZE {
                continue;
            }
            rows.push(build_row(key, value, *with, without));
        }
    }
    rows
}

fn build_row(key: &GroupKey, value: &str, with: Count, without: Count) -> LiftRow {
    let (lift, ci_low, ci_high) = lift_with_interval(with, without);
    LiftRow {
        basis: key.basis,
        app_id: key.app_id.clone(),
        os: key.os,
        platform_code: key.platform_code.clone(),
        cohort_age: key.cohort_age,
        attribute: key.attribute.clone(),
        value: value.to_owned(),
        with_n: u32::try_from(with.scored).unwrap_or(u32::MAX),
        without_n: u32::try_from(without.scored).unwrap_or(u32::MAX),
        win_rate_with: win_rate(with),
        win_rate_without: win_rate(without),
        lift,
        ci_low,
        ci_high,
    }
}

fn win_rate(count: Count) -> Decimal {
    (Decimal::from(count.wins) / Decimal::from(count.scored)).round_dp(5)
}

fn lift_with_interval(with: Count, without: Count) -> (Option<Decimal>, Option<Decimal>, Option<Decimal>) {
    let (Some((low_with, high_with)), Some((low_without, high_without))) = (
        wilson_interval(with.wins, with.scored),
        wilson_interval(without.wins, without.scored),
    ) else {
        return (None, None, None);
    };
    // wins_with / scored_with over wins_without / scored_without, kept in integers until the single division.
    let lift = (without.wins > 0)
        .then(|| (with.wins as f64 * without.scored as f64) / (without.wins as f64 * with.scored as f64));
    let ci_low = low_with / high_without;
    let ci_high = (low_without > 0.0).then(|| high_with / low_without);
    (lift.and_then(to_column), to_column(ci_low), ci_high.and_then(to_column))
}

fn to_column(number: f64) -> Option<Decimal> {
    if !number.is_finite() || !(0.0..=LIFT_COLUMN_MAX).contains(&number) {
        return None;
    }
    Decimal::from_f64(number).map(|decimal| decimal.round_dp(6))
}
