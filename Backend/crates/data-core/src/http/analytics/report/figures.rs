use contracts::analytics_country_report_v1::CountryFigures;
use contracts::analytics_daily_report_v1::{DailyFigures, Measure, RevenueSplit};
use contracts::common_v1::{self, CohortAge};
use rust_decimal::Decimal;

use super::super::delivery::DeliveryCell;
use super::super::error::ApiError;
use super::super::output;
use super::cohort::{InstallDay, Streams};
use crate::metrics::{self, CohortTotals, DeliveryTotals, Derived, Reading};

// Revenue of some install days and the Spend of those same days, the two sides of their ROAS.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Returned {
    streams: Streams,
    spend: Reading,
}

impl Returned {
    fn plus(self, other: Self) -> Self {
        Self {
            streams: self.streams.plus(other.streams),
            spend: self.spend.plus(other.spend),
        }
    }
}

// Revenue of every install day Adjust reported, and apart from it the part of the days whose Spend is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Earned {
    streams: Streams,
    returned: Option<Returned>,
}

impl Earned {
    fn of_day(streams: Streams, spend: Option<Reading>) -> Self {
        Self {
            streams,
            returned: spend.map(|spend| Returned { streams, spend }),
        }
    }

    fn plus(self, other: Self) -> Self {
        Self {
            streams: self.streams.plus(other.streams),
            returned: add(self.returned, other.returned, Returned::plus),
        }
    }
}

fn add<T>(total: Option<T>, day: Option<T>, plus: fn(T, T) -> T) -> Option<T> {
    match (total, day) {
        (Some(total), Some(day)) => Some(plus(total, day)),
        (total, day) => total.or(day),
    }
}

// The numerators and denominators of a day, a country or a whole range, summed before anything is divided (spec 7.2).
// An install day Adjust has not said anything about adds its Spend to Spend only: its revenue is not known, so it stays
// out of the ROAS, and its installs stay out of CPI and IPM, instead of counting as zero. A day whose delivery has not
// been pulled yet is the mirror of that: its installs and revenue add to theirs only, and stay out of CPI and ROAS.
// Spend is Pending only when none of the days has been pulled.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tally {
    pulled_days: u32,
    unpulled_days: u32,
    delivery: DeliveryCell,
    cohort_delivery: DeliveryCell,
    installs: Option<Reading>,
    cohort_installs: Option<Reading>,
    d0: Option<Earned>,
    dn: Option<Earned>,
}

impl Default for Tally {
    fn default() -> Self {
        Self {
            pulled_days: 0,
            unpulled_days: 0,
            delivery: DeliveryCell::EMPTY,
            cohort_delivery: DeliveryCell::EMPTY,
            installs: None,
            cohort_installs: None,
            d0: None,
            dn: None,
        }
    }
}

impl Tally {
    pub fn add(&mut self, delivery: Option<&DeliveryCell>, cohort: Option<&InstallDay>) {
        self.pulled_days += 1;
        let delivery = delivery.copied().unwrap_or(DeliveryCell::EMPTY);
        self.delivery.merge(&delivery);
        self.add_cohort(Some(&delivery), cohort);
    }

    // A day whose delivery pull has not landed: what Adjust says about it still counts, its Spend is not known.
    pub fn add_unpulled(&mut self, cohort: Option<&InstallDay>) {
        self.unpulled_days += 1;
        self.add_cohort(None, cohort);
    }

    fn add_cohort(&mut self, delivery: Option<&DeliveryCell>, cohort: Option<&InstallDay>) {
        let Some(cohort) = cohort else {
            return;
        };
        let spend = delivery.map(|cell| Reading::Known(cell.spend_usd));
        if cohort.d0.has_rows() {
            let installs = Some(cohort.d0.installs());
            self.installs = add(self.installs, installs, Reading::plus);
            if let Some(delivery) = delivery {
                self.cohort_delivery.merge(delivery);
                self.cohort_installs = add(self.cohort_installs, installs, Reading::plus);
            }
            let day = Earned::of_day(cohort.d0.streams(), spend);
            self.d0 = add(self.d0, Some(day), Earned::plus);
        }
        if let Some((_, cell)) = cohort.dn {
            let day = Earned::of_day(cell.streams(), spend);
            self.dn = add(self.dn, Some(day), Earned::plus);
        }
    }

    // The Spend of the days that are in. Also the ranking key, where Pending ranks as zero but is never shown as that.
    pub fn spend(&self) -> Decimal {
        self.delivery.spend_usd
    }

    fn totals_of(&self, cell: &DeliveryCell) -> DeliveryTotals {
        if self.pulled_days == 0 && self.unpulled_days > 0 {
            DeliveryTotals::PENDING
        } else {
            cell.totals()
        }
    }

    fn installs(&self) -> Reading {
        self.installs.unwrap_or(Reading::Pending)
    }

    // A ranking key only: Pending ranks as none, it is never shown as zero.
    pub fn ranked_installs(&self) -> Decimal {
        match self.installs() {
            Reading::Known(value) => value,
            Reading::Pending => Decimal::ZERO,
        }
    }

    fn installed(&self) -> (DeliveryTotals, CohortTotals) {
        let cohort = CohortTotals {
            attributed_installs: self.cohort_installs.unwrap_or(Reading::Pending),
            ..CohortTotals::ZERO
        };
        (self.totals_of(&self.cohort_delivery), cohort)
    }

    pub fn country_figures(&self) -> Result<CountryFigures, ApiError> {
        let delivery = self.delivery();
        let (installed, cohort) = self.installed();
        Ok(CountryFigures {
            spend_usd: money(delivery.spend_usd)?,
            impressions: count(delivery.impressions)?,
            link_clicks: count(delivery.link_clicks)?,
            cpm: derived(metrics::cpm(&delivery))?,
            ctr: derived(metrics::ctr(&delivery))?,
            installs: count(self.installs())?,
            platform_installs: count(metrics::platform_installs(&delivery))?,
            cpi: derived(metrics::cpi(&installed, &cohort))?,
            earned_d0: revenue(self.d0)?,
            roas_d0: roas(self.d0)?,
            earned_dn: revenue(self.dn)?,
            roas_dn: roas(self.dn)?,
        })
    }

    // `video` is false for a Creative without video Platform Media: Hook Rate does not apply to it.
    pub fn daily_figures(&self, video: bool, dn_age: Option<CohortAge>) -> Result<DailyFigures, ApiError> {
        let delivery = self.delivery();
        let (installed, cohort) = self.installed();
        let country = self.country_figures()?;
        Ok(DailyFigures {
            spend_usd: output::money(self.spend())?,
            impressions: country.impressions,
            link_clicks: country.link_clicks,
            cpm: country.cpm,
            ctr: country.ctr,
            cpc: derived(metrics::cpc(&delivery))?,
            installs: country.installs,
            platform_installs: country.platform_installs,
            cpi: country.cpi,
            ipm: derived(metrics::ipm(&installed, &cohort))?,
            platform_cpi: derived(metrics::platform_cpi(&delivery))?,
            hook_rate: derived(hook_rate(&delivery, video, metrics::hook_ratio))?,
            earned_d0: country.earned_d0,
            roas_d0: country.roas_d0,
            earned_dn: country.earned_dn,
            roas_dn: country.roas_dn,
            dn_age,
        })
    }

    pub fn delivery(&self) -> DeliveryTotals {
        self.totals_of(&self.delivery)
    }
}

// Hook Rate applies to video only. Hook views no row reports mean the Ad Platform had nothing to report (image Ads,
// hours with no 3-second view), so the rate is not defined rather than Pending.
pub fn hook_rate(delivery: &DeliveryTotals, video: bool, formula: fn(&DeliveryTotals) -> Derived) -> Derived {
    if !video || delivery.hook_views.is_pending() {
        return Derived::None;
    }
    formula(delivery)
}

fn measure(value: Option<String>, pending: bool) -> Result<Measure, ApiError> {
    Ok(Measure {
        value: value
            .map(common_v1::Decimal::try_from)
            .transpose()
            .map_err(ApiError::contract)?,
        pending,
    })
}

pub fn derived(value: Derived) -> Result<Measure, ApiError> {
    match value {
        Derived::Value(number) => Ok(Measure {
            value: Some(output::ratio_value(number)?),
            pending: false,
        }),
        Derived::Pending => measure(None, true),
        Derived::None => measure(None, false),
    }
}

pub fn count(value: Reading) -> Result<Measure, ApiError> {
    match value {
        Reading::Known(number) => measure(Some(output::plain(number.trunc())), false),
        Reading::Pending => measure(None, true),
    }
}

fn money(value: Reading) -> Result<Measure, ApiError> {
    match value {
        Reading::Known(number) => measure(Some(output::plain(number)), false),
        Reading::Pending => measure(None, true),
    }
}

fn revenue(earned: Option<Earned>) -> Result<RevenueSplit, ApiError> {
    revenue_split(earned.map_or(Streams::PENDING, |earned| earned.streams))
}

pub fn revenue_split(streams: Streams) -> Result<RevenueSplit, ApiError> {
    Ok(RevenueSplit {
        ad: money(streams.ad)?,
        iap: money(streams.iap)?,
        sub: money(streams.sub)?,
        counted: money(streams.counted())?,
    })
}

fn roas(earned: Option<Earned>) -> Result<RevenueSplit, ApiError> {
    let Some(Returned { streams, spend }) = earned.and_then(|earned| earned.returned) else {
        return revenue(None);
    };
    let of = |stream: Reading| derived(metrics::return_on_spend(stream, spend));
    Ok(RevenueSplit {
        ad: of(streams.ad)?,
        iap: of(streams.iap)?,
        sub: of(streams.sub)?,
        counted: of(streams.counted())?,
    })
}

#[cfg(test)]
mod tests {
    use super::super::cohort::SplitCell;
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn delivered(spend: &str, impressions: i64) -> DeliveryCell {
        DeliveryCell {
            spend_usd: d(spend),
            impressions: Decimal::from(impressions),
            link_clicks: Decimal::from(impressions / 50),
            click_through_installs: Some(Decimal::from(8)),
            view_through_installs: Some(Decimal::from(2)),
            hook_views: Some(Decimal::from(impressions / 4)),
        }
    }

    fn cohort(installs: i64, ad: &str, iap: &str, sub: &str) -> SplitCell {
        SplitCell {
            cohort_rows: 1,
            installs: Some(Decimal::from(installs)),
            ad: Some(d(ad)),
            iap: Some(d(iap)),
            sub: Some(d(sub)),
            ..SplitCell::default()
        }
    }

    fn day(cell: SplitCell, dn: Option<(CohortAge, SplitCell)>) -> InstallDay {
        InstallDay { d0: cell, dn }
    }

    fn value(measure: &Measure) -> Option<&str> {
        measure.value.as_ref().map(|value| value.as_str())
    }

    #[test]
    fn revenue_streams_sum_to_counted_and_roas_divides_each_by_the_same_spend() {
        let mut tally = Tally::default();
        let d7 = cohort(20, "30", "0", "15");
        tally.add(
            Some(&delivered("50", 10_000)),
            Some(&day(cohort(20, "10", "0", "5"), Some((CohortAge::D7, d7)))),
        );
        let figures = tally.daily_figures(true, Some(CohortAge::D7)).unwrap();
        assert_eq!(value(&figures.earned_d0.counted), Some("15"));
        assert_eq!(value(&figures.earned_dn.ad), Some("30"));
        assert_eq!(value(&figures.earned_dn.counted), Some("45"));
        assert_eq!(value(&figures.roas_dn.counted), Some("0.9"));
        assert_eq!(value(&figures.roas_dn.sub), Some("0.3"));
        assert_eq!(value(&figures.roas_dn.iap), Some("0"));
        assert_eq!(value(&figures.cpi), Some("2.5"));
        assert_eq!(value(&figures.ctr), Some("0.02"));
        assert_eq!(value(&figures.hook_rate), Some("0.25"));
        assert_eq!(value(&figures.platform_cpi), Some("5"));
        assert_eq!(figures.dn_age, Some(CohortAge::D7));
    }

    #[test]
    fn a_day_adjust_has_not_reported_is_pending_alone_and_left_out_of_the_totals_roas() {
        let mut today = Tally::default();
        today.add(Some(&delivered("40", 8_000)), None);
        let alone = today.daily_figures(true, None).unwrap();
        assert!(alone.earned_d0.counted.pending && alone.roas_dn.ad.pending && alone.installs.pending);
        assert!(alone.cpi.pending);
        assert_eq!(alone.spend_usd.as_str(), "40");

        let mut range = Tally::default();
        range.add(
            Some(&delivered("50", 10_000)),
            Some(&day(cohort(20, "10", "0", "0"), None)),
        );
        range.add(Some(&delivered("40", 8_000)), None);
        let totals = range.daily_figures(true, None).unwrap();
        assert_eq!(range.spend(), d("90"));
        assert_eq!(
            value(&totals.roas_d0.counted),
            Some("0.2"),
            "10 over the 50 of the day Adjust reported"
        );
        assert_eq!(
            value(&totals.cpi),
            Some("2.5"),
            "50 over 20 installs; today's Spend has no installs yet"
        );
        assert!(totals.earned_dn.counted.pending, "no install day has a complete Dn");
    }

    #[test]
    fn one_pending_install_day_makes_the_range_revenue_pending() {
        let mut waiting = cohort(20, "10", "0", "0");
        waiting.sub = None;
        waiting.sub_null = 1;
        let mut range = Tally::default();
        range.add(
            Some(&delivered("50", 10_000)),
            Some(&day(cohort(20, "10", "0", "0"), None)),
        );
        range.add(Some(&delivered("50", 10_000)), Some(&day(waiting, None)));
        let totals = range.country_figures().unwrap();
        assert!(totals.earned_d0.counted.pending);
        assert!(totals.roas_d0.counted.pending);
        assert_eq!(
            value(&totals.earned_d0.ad),
            Some("20"),
            "the known streams still add up"
        );
    }

    #[test]
    fn an_unpulled_day_adds_its_installs_and_revenue_but_stays_out_of_cpi_and_roas() {
        let mut range = Tally::default();
        range.add(
            Some(&delivered("50", 10_000)),
            Some(&day(cohort(20, "10", "0", "0"), None)),
        );
        range.add_unpulled(Some(&day(cohort(80, "90", "0", "0"), None)));
        let totals = range.country_figures().unwrap();
        assert_eq!(value(&totals.spend_usd), Some("50"));
        assert_eq!(value(&totals.cpm), Some("5"));
        assert_eq!(value(&totals.installs), Some("100"));
        assert_eq!(
            value(&totals.cpi),
            Some("2.5"),
            "50 over the 20 installs of the pulled day"
        );
        assert_eq!(value(&totals.earned_d0.counted), Some("100"));
        assert_eq!(
            value(&totals.roas_d0.counted),
            Some("0.2"),
            "10 over the 50 of the pulled day"
        );
    }

    #[test]
    fn installs_of_unpulled_days_alone_never_give_a_cpi_or_a_roas() {
        let mut range = Tally::default();
        range.add(Some(&delivered("50", 10_000)), None);
        range.add_unpulled(Some(&day(cohort(80, "90", "0", "0"), None)));
        let totals = range.country_figures().unwrap();
        assert_eq!(value(&totals.spend_usd), Some("50"));
        assert!(totals.cpi.pending && totals.roas_d0.counted.pending);
    }

    #[test]
    fn hook_rate_is_not_defined_without_video_or_without_reported_hook_views() {
        let mut tally = Tally::default();
        tally.add(Some(&delivered("50", 10_000)), None);
        let image = tally.daily_figures(false, None).unwrap();
        assert_eq!((value(&image.hook_rate), image.hook_rate.pending), (None, false));

        let mut silent = delivered("50", 10_000);
        silent.hook_views = None;
        let mut tally = Tally::default();
        tally.add(Some(&silent), None);
        let none_reported = tally.daily_figures(true, None).unwrap();
        assert_eq!(
            (value(&none_reported.hook_rate), none_reported.hook_rate.pending),
            (None, false)
        );
    }
}
