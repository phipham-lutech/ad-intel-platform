use std::cmp::Ordering;
use std::collections::BTreeMap;

use rust_decimal::Decimal;
use sqlx::types::Uuid;

use super::{Traits, UNKNOWN};
use crate::http::analytics::delivery::DeliveryCell;
use crate::metrics::{self, Derived};

pub const MIN_CREATIVES: usize = 5;
pub const SAMPLES: usize = 3;

// The Delivery of one Creative on the Ad Platform compared.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cost {
    pub creative_id: Uuid,
    pub cell: DeliveryCell,
}

impl Cost {
    pub fn cpi(&self) -> Option<Decimal> {
        cpi(&self.cell).value()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Verdict {
    Cheaper,
    Similar,
    Pricier,
    TooFew,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Group {
    pub attribute: &'static str,
    pub value: String,
    pub cell: DeliveryCell,
    pub creatives: usize,
    pub cheaper: usize,
    pub ratio: Option<Decimal>,
    pub verdict: Verdict,
    pub samples: Vec<Cost>,
}

pub fn cpi(cell: &DeliveryCell) -> Derived {
    metrics::platform_cpi(&cell.totals())
}

pub fn sum<'a>(costs: impl IntoIterator<Item = &'a Cost>) -> DeliveryCell {
    let mut total = DeliveryCell::EMPTY;
    for cost in costs {
        total.merge(&cost.cell);
    }
    total
}

// Creatives with a platform CPI, cheapest first. One without an install has no CPI and is not listed.
pub fn cheapest<'a>(costs: impl IntoIterator<Item = &'a Cost>, limit: usize) -> Vec<Cost> {
    let mut priced: Vec<(Decimal, &Cost)> = costs
        .into_iter()
        .filter_map(|cost| cost.cpi().map(|cpi| (cpi, cost)))
        .collect();
    priced.sort_by(|(left_cpi, left), (right_cpi, right)| {
        left_cpi
            .cmp(right_cpi)
            .then_with(|| right.cell.spend_usd.cmp(&left.cell.spend_usd))
            .then_with(|| left.creative_id.cmp(&right.creative_id))
    });
    priced.into_iter().take(limit).map(|(_, cost)| cost.clone()).collect()
}

pub fn labelled(compared: &[Cost], traits: &Traits, attribute: &str) -> usize {
    compared
        .iter()
        .filter(|cost| traits.value(cost.creative_id, attribute) != UNKNOWN)
        .count()
}

// Every known Attribute value of the compared Creatives against the platform CPI of the whole App. Creatives without a
// trusted value are left out: "unknown" is no kind of Creative to make more of.
pub fn groups(compared: &[Cost], traits: &Traits, attributes: &[&'static str], app_cpi: Decimal) -> Vec<Group> {
    let mut groups = Vec::new();
    for attribute in attributes {
        let mut by_value: BTreeMap<&str, Vec<&Cost>> = BTreeMap::new();
        for cost in compared {
            let value = traits.value(cost.creative_id, attribute);
            if value != UNKNOWN {
                by_value.entry(value).or_default().push(cost);
            }
        }
        groups.extend(
            by_value
                .into_iter()
                .map(|(value, members)| group(attribute, value, &members, app_cpi)),
        );
    }
    groups.sort_by(|left, right| {
        left.verdict
            .cmp(&right.verdict)
            .then_with(|| by_ratio(left.ratio, right.ratio))
            .then_with(|| right.cell.spend_usd.cmp(&left.cell.spend_usd))
            .then_with(|| left.attribute.cmp(right.attribute))
            .then_with(|| left.value.cmp(&right.value))
    });
    groups
}

fn group(attribute: &'static str, value: &str, members: &[&Cost], app_cpi: Decimal) -> Group {
    let cell = sum(members.iter().copied());
    let cheaper = members
        .iter()
        .filter(|cost| cost.cpi().is_some_and(|cpi| cpi < app_cpi))
        .count();
    let ratio = cpi(&cell).value().and_then(|cpi| cpi.checked_div(app_cpi));
    Group {
        attribute,
        value: value.to_owned(),
        creatives: members.len(),
        cheaper,
        ratio,
        verdict: verdict(members.len(), cheaper, ratio, cell.spend_usd),
        samples: cheapest(members.iter().copied(), SAMPLES),
        cell,
    }
}

// The pooled CPI alone lets one Creative with a large Spend speak for the group, so half of the Creatives have to point
// the same way. Spend that bought no install at all is the dearest outcome, though it has no CPI to divide.
fn verdict(creatives: usize, cheaper: usize, ratio: Option<Decimal>, spend: Decimal) -> Verdict {
    let below = Decimal::new(9, 1);
    let above = Decimal::new(11, 1);
    if creatives < MIN_CREATIVES || spend.is_zero() {
        return Verdict::TooFew;
    }
    match ratio {
        Some(ratio) if ratio <= below && cheaper * 2 >= creatives => Verdict::Cheaper,
        Some(ratio) if ratio >= above && cheaper * 2 <= creatives => Verdict::Pricier,
        Some(_) => Verdict::Similar,
        None => Verdict::Pricier,
    }
}

fn by_ratio(left: Option<Decimal>, right: Option<Decimal>) -> Ordering {
    match (left, right) {
        (Some(left), Some(right)) => left.cmp(&right),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cost(id: u128, spend: i64, installs: Option<i64>) -> Cost {
        Cost {
            creative_id: Uuid::from_u128(id),
            cell: DeliveryCell {
                spend_usd: Decimal::from(spend),
                click_through_installs: installs.map(Decimal::from),
                view_through_installs: installs.map(|_| Decimal::ZERO),
                ..DeliveryCell::EMPTY
            },
        }
    }

    fn judge(creatives: usize, cheaper: usize, ratio: &str) -> Verdict {
        verdict(creatives, cheaper, Some(ratio.parse().unwrap()), Decimal::ONE)
    }

    #[test]
    fn a_verdict_needs_both_the_pooled_cpi_and_half_of_the_creatives() {
        assert_eq!(judge(5, 3, "0.9"), Verdict::Cheaper);
        assert_eq!(judge(6, 3, "0.5"), Verdict::Cheaper);
        assert_eq!(
            judge(5, 2, "0.5"),
            Verdict::Similar,
            "one large Creative carries the group"
        );
        assert_eq!(judge(5, 5, "0.91"), Verdict::Similar);
        assert_eq!(judge(6, 3, "1.1"), Verdict::Pricier);
        assert_eq!(judge(5, 3, "1.5"), Verdict::Similar);
        assert_eq!(judge(4, 4, "0.1"), Verdict::TooFew);
    }

    #[test]
    fn spend_without_an_install_is_pricier_and_no_spend_is_no_verdict() {
        assert_eq!(verdict(5, 0, None, Decimal::ONE), Verdict::Pricier);
        assert_eq!(verdict(5, 0, None, Decimal::ZERO), Verdict::TooFew);
    }

    #[test]
    fn the_cheapest_come_first_and_one_without_installs_is_not_listed() {
        let costs = [
            cost(1, 100, Some(10)),
            cost(2, 100, Some(50)),
            cost(3, 100, Some(0)),
            cost(4, 100, None),
            cost(5, 200, Some(20)),
        ];
        let ids: Vec<u128> = cheapest(&costs, 3)
            .iter()
            .map(|cost| cost.creative_id.as_u128())
            .collect();
        assert_eq!(ids, [2, 5, 1], "equal CPI: the larger Spend first");
        assert_eq!(cheapest(&costs, 1).len(), 1);
    }

    #[test]
    fn a_creative_without_installs_still_adds_its_spend_to_the_sum() {
        let total = sum(&[cost(1, 100, Some(50)), cost(2, 100, None)]);
        assert_eq!(cpi(&total), Derived::Value(Decimal::from(4)));
    }
}
