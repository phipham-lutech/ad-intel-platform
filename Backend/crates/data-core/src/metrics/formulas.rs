use std::collections::BTreeMap;

use rust_decimal::Decimal;

use super::reading::{Derived, Ratio};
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

pub fn platform_cpi(delivery: &DeliveryTotals) -> Derived {
    let platform_installs = delivery.click_through_installs.plus(delivery.view_through_installs);
    Ratio {
        numerator: delivery.spend_usd,
        denominator: platform_installs,
    }
    .evaluate(UNIT)
}

// Revenue of the Cohort at Dx over the Spend of its install days; `install_day_delivery` must cover those days.
pub fn roas(kind: RevenueKind, cohort: &CohortTotals, install_day_delivery: &DeliveryTotals) -> Derived {
    Ratio {
        numerator: cohort.revenue(kind),
        denominator: install_day_delivery.spend_usd,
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
