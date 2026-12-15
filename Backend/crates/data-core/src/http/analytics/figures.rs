use rust_decimal::Decimal;

use super::cohort::CohortCell;
use super::delivery::DeliveryCell;
use crate::metrics::{self, COUNTED_REVENUE, CohortTotals, DeliveryTotals, Derived, Reading};

// The numerators and denominators of one group of rows, side by side, and every metric derived from them. Each metric
// comes from crate::metrics (ADR 0001): this file only picks the inputs.
#[derive(Debug, Clone, Copy)]
pub struct Figures {
    pub delivery: DeliveryTotals,
    pub cohort: CohortTotals,
}

impl Figures {
    pub fn new(delivery: &DeliveryCell, cohort: &CohortCell) -> Self {
        Self {
            delivery: delivery.totals(),
            cohort: cohort.totals(),
        }
    }

    pub fn spend(&self) -> Decimal {
        match self.delivery.spend_usd {
            Reading::Known(value) => value,
            Reading::Pending => Decimal::ZERO,
        }
    }

    pub fn installs(&self) -> Reading {
        self.cohort.attributed_installs
    }

    pub fn cpi(&self) -> Derived {
        metrics::cpi(&self.delivery, &self.cohort)
    }

    pub fn ipm(&self) -> Derived {
        metrics::ipm(&self.delivery, &self.cohort)
    }

    // ROAS at the Cohort Age the cohort sums were read at: revenue of the Cohorts over the Spend of their install days.
    pub fn roas(&self) -> Derived {
        metrics::roas(COUNTED_REVENUE, &self.cohort, &self.delivery)
    }

    pub fn ltv(&self) -> Derived {
        metrics::ltv(COUNTED_REVENUE, &self.cohort)
    }

    // Some Attributed Install or Cohort revenue of the group is not in yet, or Adjust has sent nothing at all.
    pub fn mmp_pending(&self) -> bool {
        self.cohort.attributed_installs.is_pending() || self.cohort.revenue(COUNTED_REVENUE).is_pending()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn delivery(spend: &str, impressions: i64) -> DeliveryCell {
        DeliveryCell {
            spend_usd: d(spend),
            impressions: Decimal::from(impressions),
            ..DeliveryCell::EMPTY
        }
    }

    fn cohort(installs: i64, ad: &str) -> CohortCell {
        CohortCell {
            cohort_rows: 2,
            installs: Some(Decimal::from(installs)),
            ad_rev: Some(d(ad)),
            iap_rev: Some(Decimal::ZERO),
            sub_rev: Some(Decimal::ZERO),
            counted_rev: Some(d(ad)),
            ..CohortCell::default()
        }
    }

    #[test]
    fn metrics_divide_the_summed_numerators_and_denominators() {
        let figures = Figures::new(&delivery("100", 20_000), &cohort(50, "150"));
        assert_eq!(figures.cpi(), Derived::Value(d("2")));
        assert_eq!(figures.roas(), Derived::Value(d("1.5")));
        assert_eq!(figures.ipm(), Derived::Value(d("2.5")));
        assert!(!figures.mmp_pending());
    }

    #[test]
    fn roas_and_ltv_count_the_money_not_the_gross_streams() {
        let mut cell = cohort(50, "150");
        cell.iap_rev = Some(d("900"));
        cell.sub_rev = None;
        cell.sub_null = 2;
        cell.counted_rev = Some(d("120"));
        let figures = Figures::new(&delivery("100", 20_000), &cell);
        assert_eq!(figures.roas(), Derived::Value(d("1.2")));
        assert_eq!(figures.ltv(), Derived::Value(d("2.4")));
        assert!(
            !figures.mmp_pending(),
            "a stream that does not count holds nothing back"
        );

        cell.counted_null = 1;
        assert!(Figures::new(&delivery("100", 20_000), &cell).mmp_pending());
    }

    #[test]
    fn no_cohort_row_is_pending_not_zero() {
        let figures = Figures::new(&delivery("100", 20_000), &CohortCell::default());
        assert_eq!(figures.cpi(), Derived::Pending);
        assert_eq!(figures.roas(), Derived::Pending);
        assert!(figures.mmp_pending());
    }

    #[test]
    fn a_pending_install_count_keeps_revenue_metrics_apart() {
        let mut cell = cohort(50, "150");
        cell.installs_null = 1;
        let figures = Figures::new(&delivery("100", 20_000), &cell);
        assert_eq!(figures.cpi(), Derived::Pending);
        assert_eq!(figures.roas(), Derived::Value(d("1.5")));
        assert!(figures.mmp_pending());
    }

    #[test]
    fn confirmed_zero_installs_make_cpi_undefined_and_roas_zero() {
        let mut cell = cohort(0, "0");
        cell.installs = Some(Decimal::ZERO);
        let figures = Figures::new(&delivery("100", 20_000), &cell);
        assert_eq!(figures.cpi(), Derived::None);
        assert_eq!(figures.roas(), Derived::Value(Decimal::ZERO));
        assert!(!figures.mmp_pending());
    }
}
