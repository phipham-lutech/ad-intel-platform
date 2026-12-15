use std::iter::Sum;
use std::ops::Add;

use super::reading::Reading;

// Ad Platform side numerators and denominators summed over a set of rows (ads, hours, days).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DeliveryTotals {
    pub spend_usd: Reading,
    pub impressions: Reading,
    pub link_clicks: Reading,
    pub click_through_installs: Reading,
    pub view_through_installs: Reading,
    pub hook_views: Reading,
}

impl DeliveryTotals {
    pub const ZERO: Self = Self {
        spend_usd: Reading::ZERO,
        impressions: Reading::ZERO,
        link_clicks: Reading::ZERO,
        click_through_installs: Reading::ZERO,
        view_through_installs: Reading::ZERO,
        hook_views: Reading::ZERO,
    };
}

impl Add for DeliveryTotals {
    type Output = Self;

    fn add(self, other: Self) -> Self {
        Self {
            spend_usd: self.spend_usd.plus(other.spend_usd),
            impressions: self.impressions.plus(other.impressions),
            link_clicks: self.link_clicks.plus(other.link_clicks),
            click_through_installs: self.click_through_installs.plus(other.click_through_installs),
            view_through_installs: self.view_through_installs.plus(other.view_through_installs),
            hook_views: self.hook_views.plus(other.hook_views),
        }
    }
}

impl Sum for DeliveryTotals {
    fn sum<I: Iterator<Item = Self>>(rows: I) -> Self {
        rows.fold(Self::ZERO, Add::add)
    }
}

// MMP side numerators of one Cohort Age Dx summed over a set of Cohorts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CohortTotals {
    pub attributed_installs: Reading,
    pub ad_revenue: Reading,
    pub iap_revenue: Reading,
    pub sub_revenue: Reading,
}

impl CohortTotals {
    pub const ZERO: Self = Self {
        attributed_installs: Reading::ZERO,
        ad_revenue: Reading::ZERO,
        iap_revenue: Reading::ZERO,
        sub_revenue: Reading::ZERO,
    };

    pub fn revenue(&self, kind: RevenueKind) -> Reading {
        match kind {
            RevenueKind::Ad => self.ad_revenue,
            RevenueKind::Iap => self.iap_revenue,
            RevenueKind::Sub => self.sub_revenue,
            RevenueKind::All => self.ad_revenue.plus(self.iap_revenue).plus(self.sub_revenue),
        }
    }
}

impl Add for CohortTotals {
    type Output = Self;

    fn add(self, other: Self) -> Self {
        Self {
            attributed_installs: self.attributed_installs.plus(other.attributed_installs),
            ad_revenue: self.ad_revenue.plus(other.ad_revenue),
            iap_revenue: self.iap_revenue.plus(other.iap_revenue),
            sub_revenue: self.sub_revenue.plus(other.sub_revenue),
        }
    }
}

impl Sum for CohortTotals {
    fn sum<I: Iterator<Item = Self>>(rows: I) -> Self {
        rows.fold(Self::ZERO, Add::add)
    }
}

// The revenue ROAS, LTV and the Score count: Ad Revenue only, for every App whatever its monetization. IAP and
// Subscription Revenue reach the business only after store fees, a formula not defined yet; until it is, their gross
// figures are stored and shown on their own but never counted.
pub const COUNTED_REVENUE: RevenueKind = RevenueKind::Ad;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RevenueKind {
    All,
    Ad,
    Iap,
    Sub,
}
