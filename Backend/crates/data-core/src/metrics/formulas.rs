use std::collections::BTreeMap;

use rust_decimal::Decimal;

use super::reading::{Derived, Ratio, Reading};
use super::totals::{CohortTotals, DeliveryTotals, RevenueKind};

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);
const PER_MILLE: Decimal = Decimal::from_parts(1000, 0, 0, false, 0);
const UNIT: Decimal = Decimal::ONE;

pub fn cpm(delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: delivery.spend_usd,
        denominator: delivery.impressions,
    }
    .evaluate(PER_MILLE)
}

pub fn link_ctr(delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: delivery.link_clicks,
        denominator: delivery.impressions,
    }
    .evaluate(PERCENT)
}

// The same ratio as link_ctr as a fraction (0..1), the unit the daily reports carry.
pub fn ctr(delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: delivery.link_clicks,
        denominator: delivery.impressions,
    }
    .evaluate(UNIT)
}

pub fn cpc(delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: delivery.spend_usd,
        denominator: delivery.link_clicks,
    }
    .evaluate(UNIT)
}

// Only click-through installs are counted, so view-through installs can never push this above 100% of link clicks.
pub fn ct_cvr(delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: delivery.click_through_installs,
        denominator: delivery.link_clicks,
    }
    .evaluate(PERCENT)
}

pub fn mmp_cvr(delivery: &DeliveryTotals, cohort: &CohortTotals) -> Derived {
    Ratio {
        numerator: cohort.attributed_installs,
        denominator: delivery.link_clicks,
    }
    .evaluate(PERCENT)
}

pub fn ipm(delivery: &DeliveryTotals, cohort: &CohortTotals) -> Derived {
    Ratio {
        numerator: cohort.attributed_installs,
        denominator: delivery.impressions,
    }
    .evaluate(PER_MILLE)
}

pub fn cpi(delivery: &DeliveryTotals, cohort: &CohortTotals) -> Derived {
    Ratio {
        numerator: delivery.spend_usd,
        denominator: cohort.attributed_installs,
    }
    .evaluate(UNIT)
}

pub fn platform_installs(delivery: &DeliveryTotals) -> Reading {
    delivery.click_through_installs.plus(delivery.view_through_installs)
}

pub fn platform_cpi(delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: delivery.spend_usd,
        denominator: platform_installs(delivery),
    }
    .evaluate(UNIT)
}

// Revenue of the Cohort at Dx over the Spend of its install days; `install_day_delivery` must cover those days.
pub fn roas(kind: RevenueKind, cohort: &CohortTotals, install_day_delivery: &DeliveryTotals) -> Derived {
    return_on_spend(cohort.revenue(kind), install_day_delivery.spend_usd)
}

// ROAS of one revenue figure (a single stream, say) over the Spend of the install days it was earned on.
pub fn return_on_spend(revenue: Reading, install_day_spend: Reading) -> Derived {
    Ratio {
        numerator: revenue,
        denominator: install_day_spend,
    }
    .evaluate(UNIT)
}

pub fn ltv(kind: RevenueKind, cohort: &CohortTotals) -> Derived {
    Ratio {
        numerator: cohort.revenue(kind),
        denominator: cohort.attributed_installs,
    }
    .evaluate(UNIT)
}

pub fn hook_rate(delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: delivery.hook_views,
        denominator: delivery.impressions,
    }
    .evaluate(PERCENT)
}

// hook_rate as a fraction (0..1), the unit the daily reports carry.
pub fn hook_ratio(delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: delivery.hook_views,
        denominator: delivery.impressions,
    }
    .evaluate(UNIT)
}

// Hook views are defined per Ad Platform (Meta 3s, TikTok 2s), so rows are summed and divided inside each key only.
pub fn hook_rates_by_platform<K: Ord>(rows: impl IntoIterator<Item = (K, DeliveryTotals)>) -> BTreeMap<K, Derived> {
    let mut totals: BTreeMap<K, DeliveryTotals> = BTreeMap::new();
    for (platform, row) in rows {
        let entry = totals.entry(platform).or_insert(DeliveryTotals::ZERO);
        *entry = *entry + row;
    }
    totals
        .into_iter()
        .map(|(platform, total)| (platform, hook_rate(&total)))
        .collect()
}

// A part of a whole, 0..1: the Spend of one Attribute value over the Spend of its scope, the Top Creatives with a value
// over all Top Creatives.
pub fn share(part: Reading, whole: Reading) -> Derived {
    Ratio {
        numerator: part,
        denominator: whole,
    }
    .evaluate(UNIT)
}

// How many times more often something appears in a group than in its base: 2 means twice as often.
pub fn share_index(group_share: Reading, base_share: Reading) -> Derived {
    Ratio {
        numerator: group_share,
        denominator: base_share,
    }
    .evaluate(UNIT)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn k(text: &str) -> Reading {
        Reading::Known(text.parse().unwrap())
    }

    #[test]
    fn a_share_is_the_part_over_the_whole() {
        assert_eq!(share(k("300"), k("1200")), Derived::Value("0.25".parse().unwrap()));
        assert_eq!(share(k("0"), k("0")), Derived::None);
        assert_eq!(share(Reading::Pending, k("10")), Derived::Pending);
    }

    #[test]
    fn a_share_index_compares_a_share_with_its_base() {
        assert_eq!(share_index(k("0.5"), k("0.25")), Derived::Value(Decimal::TWO));
        assert_eq!(share_index(k("0.5"), k("0")), Derived::None);
    }
}
