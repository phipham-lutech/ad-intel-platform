use chrono::NaiveDate;
use rust_decimal::Decimal;

use super::facts::{CohortDay, DeliveryDay, RevenueStreams, SubjectFacts};
use super::window::EvalWindow;
use crate::eval::label::{DailyPoint, GateInputs};
use crate::eval::score::{Level, SubjectMetrics, stability_score};
use crate::metrics::{
    CohortTotals, DeliveryTotals, Derived, Ratio, Reading, RevenueKind, cpi, ct_cvr, hook_rate, ipm, link_ctr,
    platform_cpi, roas,
};

const PERCENT: Decimal = Decimal::from_parts(100, 0, 0, false, 0);

// What one subject's Evaluation measures before Data Trust and the Peer Group come in: the metrics of its window, the
// Gate inputs that do not depend on the Score, and the daily series the Label trend rules read.
#[derive(Debug, Clone, PartialEq)]
pub struct Measured {
    pub platform_only: bool,
    // data_trust is empty here; the caller fills it in from Data Trust.
    pub metrics: SubjectMetrics,
    // coverage, data_trust and good_time_ratio are empty here.
    pub gates: GateInputs,
    // One entry per window day, oldest first, in install-day order of the Cohort Age of the Evaluation.
    pub daily: Vec<DailyPoint>,
    pub window_delivery: DeliveryTotals,
    pub window_cohort: CohortTotals,
}

// A Creative without any Adjust Cohort row cannot be matched to its Adjust data (spec 7.5, creative level): it is
// scored on Ad Platform metrics only. A Campaign always has Adjust rows or none by its own, never a "platform only"
// mode.
pub fn is_platform_only(facts: &SubjectFacts) -> bool {
    facts.level == Level::Creative && facts.cohort.is_empty()
}

pub fn measure(facts: &SubjectFacts, window: &EvalWindow, streams: RevenueStreams) -> Measured {
    let platform_only = is_platform_only(facts);
    let dates = window.window_dates();
    let days: Vec<WindowDay> = dates
        .iter()
        .map(|date| WindowDay::read(facts, *date, streams, platform_only))
        .collect();

    let window_delivery: DeliveryTotals = days.iter().map(|day| day.delivery).sum();
    let window_cohort: CohortTotals = days.iter().map(|day| day.cohort).sum();
    let daily: Vec<DailyPoint> = days.iter().map(WindowDay::point).collect();

    let roas_series: Vec<Derived> = daily.iter().map(|day| day.roas).collect();
    let metrics = if platform_only {
        SubjectMetrics {
            platform_cpi: platform_cpi(&window_delivery),
            link_ctr: link_ctr(&window_delivery),
            hook_rate: hook_of(&window_delivery),
            ct_cvr: ct_cvr(&window_delivery),
            ..SubjectMetrics::EMPTY
        }
    } else {
        SubjectMetrics {
            roas: roas(RevenueKind::All, &window_cohort, &window_delivery),
            cpi: cpi(&window_delivery, &window_cohort),
            ipm: ipm(&window_delivery, &window_cohort),
            retention: retention(facts, &dates, &days, &window_cohort),
            platform_cpi: platform_cpi(&window_delivery),
            link_ctr: link_ctr(&window_delivery),
            hook_rate: hook_of(&window_delivery),
            ct_cvr: ct_cvr(&window_delivery),
            stability: stability_score(&roas_series),
            data_trust: Derived::None,
        }
    };
    let gates = GateInputs {
        active_days: active_days(facts, window),
        spend_usd: cumulative_spend(facts, window),
        installs: cumulative_installs(facts, window, platform_only),
        coverage: Derived::None,
        data_trust: Derived::None,
        has_pending: has_pending(&metrics, platform_only),
        good_time_ratio: Derived::None,
    };
    Measured {
        platform_only,
        metrics,
        gates,
        daily,
        window_delivery,
        window_cohort,
    }
}

struct WindowDay {
    delivery: DeliveryTotals,
    cohort: CohortTotals,
    platform_only: bool,
}

impl WindowDay {
    fn read(facts: &SubjectFacts, date: NaiveDate, streams: RevenueStreams, platform_only: bool) -> Self {
        let delivery: DeliveryTotals = facts
            .delivery
            .iter()
            .filter(|row| row.date == date)
            .map(delivery_totals)
            .sum();
        let spent = delivery.spend_usd != Reading::ZERO;
        let cohort = match facts.cohort.iter().find(|row| row.install_date == date) {
            Some(row) => cohort_totals(row, streams),
            // A day with Spend and no Cohort row is a day the MMP has not reported; a day with no Spend has nothing to
            // report.
            None if spent => PENDING_COHORT,
            None => CohortTotals::ZERO,
        };
        Self {
            delivery,
            cohort,
            platform_only,
        }
    }

    fn point(&self) -> DailyPoint {
        if self.platform_only {
            return DailyPoint {
                roas: Derived::None,
                ipm: Derived::None,
                spend_usd: self.delivery.spend_usd,
            };
        }
        DailyPoint {
            roas: roas(RevenueKind::All, &self.cohort, &self.delivery),
            ipm: ipm(&self.delivery, &self.cohort),
            spend_usd: self.delivery.spend_usd,
        }
    }
}

const PENDING_COHORT: CohortTotals = CohortTotals {
    attributed_installs: Reading::Pending,
    ad_revenue: Reading::Pending,
    iap_revenue: Reading::Pending,
    sub_revenue: Reading::Pending,
};

fn count(value: i64) -> Reading {
    Reading::Known(Decimal::from(value))
}

fn optional_count(value: Option<i64>) -> Reading {
    value.map_or(Reading::Pending, count)
}

fn delivery_totals(row: &DeliveryDay) -> DeliveryTotals {
    DeliveryTotals {
        spend_usd: Reading::Known(row.spend_usd),
        impressions: count(row.impressions),
        link_clicks: count(row.link_clicks),
        click_through_installs: optional_count(row.click_through_installs),
        view_through_installs: optional_count(row.view_through_installs),
        hook_views: optional_count(row.hook_views),
    }
}

fn cohort_totals(row: &CohortDay, streams: RevenueStreams) -> CohortTotals {
    let stream = |used: bool, value: Option<Decimal>| {
        if used {
            Reading::from_option(value)
        } else {
            Reading::ZERO
        }
    };
    CohortTotals {
        attributed_installs: optional_count(row.attributed_installs),
        ad_revenue: stream(streams.ad, row.ad_rev),
        iap_revenue: stream(streams.iap, row.iap_rev),
        sub_revenue: stream(streams.sub, row.sub_rev),
    }
}

// Hook views exist only on platforms that report video metrics (Google Ads has none): an absent figure is "no Hook
// Rate", not a Pending one, so the platform is simply ranked without it.
fn hook_of(delivery: &DeliveryTotals) -> Derived {
    if delivery.hook_views.is_pending() {
        Derived::None
    } else {
        hook_rate(delivery)
    }
}

// UNVERIFIED(SPK-002): Adjust may not return retention at all, and the figure is read as retained users per Cohort Age.
// Retained users over installs of the window, in percent. Adjust may not return retention at all:
// a window where no Cohort day has a figure has no retention, and the weight is shared out; a window where some days
// have one and others do not is Pending.
fn retention(facts: &SubjectFacts, dates: &[NaiveDate], days: &[WindowDay], cohort: &CohortTotals) -> Derived {
    let rows: Vec<&CohortDay> = facts
        .cohort
        .iter()
        .filter(|row| dates.contains(&row.install_date))
        .collect();
    if rows.iter().all(|row| row.retained_users.is_none()) {
        return Derived::None;
    }
    let retained = days.iter().zip(dates).fold(Reading::ZERO, |sum, (day, date)| {
        let figure = match facts.cohort.iter().find(|row| row.install_date == *date) {
            Some(row) => optional_count(row.retained_users),
            None if day.cohort == CohortTotals::ZERO => Reading::ZERO,
            None => Reading::Pending,
        };
        sum.plus(figure)
    });
    Ratio {
        numerator: retained,
        denominator: cohort.attributed_installs,
    }
    .evaluate(PERCENT)
}

fn active_days(facts: &SubjectFacts, window: &EvalWindow) -> u32 {
    let days = facts
        .delivery
        .iter()
        .filter(|row| in_lookback(row.date, window) && row.spend_usd > Decimal::ZERO)
        .count();
    u32::try_from(days).unwrap_or(u32::MAX)
}

fn in_lookback(date: NaiveDate, window: &EvalWindow) -> bool {
    date >= window.lookback_start() && date <= window.eval_date
}

fn cumulative_spend(facts: &SubjectFacts, window: &EvalWindow) -> Reading {
    facts
        .delivery
        .iter()
        .filter(|row| in_lookback(row.date, window))
        .fold(Reading::ZERO, |sum, row| sum.plus(Reading::Known(row.spend_usd)))
}

// Attributed Installs, or for a platform-only Creative the Click-through Installs the Ad Platform reports (G3).
fn cumulative_installs(facts: &SubjectFacts, window: &EvalWindow, platform_only: bool) -> Reading {
    if platform_only {
        return facts
            .delivery
            .iter()
            .filter(|row| in_lookback(row.date, window))
            .fold(Reading::ZERO, |sum, row| {
                sum.plus(optional_count(row.click_through_installs))
            });
    }
    facts
        .cohort
        .iter()
        .filter(|row| in_lookback(row.install_date, window))
        .fold(Reading::ZERO, |sum, row| {
            sum.plus(optional_count(row.attributed_installs))
        })
}

// A Pending figure among the ones the Evaluation is built on: Gate G4 does not pass while any is open.
fn has_pending(metrics: &SubjectMetrics, platform_only: bool) -> bool {
    let relevant: &[Derived] = if platform_only {
        &[metrics.platform_cpi, metrics.link_ctr, metrics.ct_cvr]
    } else {
        &[
            metrics.roas,
            metrics.cpi,
            metrics.ipm,
            metrics.retention,
            metrics.stability,
        ]
    };
    relevant.iter().any(|metric| metric.is_pending())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::eval::score::CohortAge;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn window() -> EvalWindow {
        EvalWindow::new(day("2026-12-14"), CohortAge::D7)
    }

    const ALL: RevenueStreams = RevenueStreams {
        ad: true,
        iap: true,
        sub: true,
    };

    fn delivery(date: NaiveDate, spend: &str) -> DeliveryDay {
        DeliveryDay {
            date,
            spend_usd: d(spend),
            impressions: 10_000,
            link_clicks: 200,
            click_through_installs: Some(40),
            view_through_installs: Some(5),
            hook_views: Some(3_000),
        }
    }

    fn cohort(date: NaiveDate, installs: Option<i64>, revenue: Option<&str>) -> CohortDay {
        CohortDay {
            install_date: date,
            attributed_installs: installs,
            ad_rev: revenue.map(d),
            iap_rev: Some(Decimal::ZERO),
            sub_rev: Some(Decimal::ZERO),
            retained_users: None,
        }
    }

    fn facts(level: Level, delivery: Vec<DeliveryDay>, cohort: Vec<CohortDay>) -> SubjectFacts {
        SubjectFacts {
            level,
            subject_id: "s1".to_owned(),
            platform_code: "meta".to_owned(),
            ad_account_ids: Vec::new(),
            delivery,
            cohort,
            past_scores: Vec::new(),
        }
    }

    fn full_window(spend: &str, installs: i64, revenue: &str) -> (Vec<DeliveryDay>, Vec<CohortDay>) {
        let dates = window().window_dates();
        let delivery = dates.iter().map(|date| delivery(*date, spend)).collect();
        let cohort = dates
            .iter()
            .map(|date| cohort(*date, Some(installs), Some(revenue)))
            .collect();
        (delivery, cohort)
    }

    #[test]
    fn roas_cpi_and_ipm_are_ratios_of_window_sums() {
        let (delivery, cohort) = full_window("100", 50, "70");
        let measured = measure(&facts(Level::Campaign, delivery, cohort), &window(), ALL);

        assert_eq!(measured.metrics.roas, Derived::Value(d("0.7")));
        assert_eq!(measured.metrics.cpi, Derived::Value(d("2")));
        // 700 installs / 140,000 impressions x 1000
        assert_eq!(measured.metrics.ipm, Derived::Value(d("5")));
        assert!(!measured.platform_only);
        assert_eq!(measured.daily.len(), 14);
    }

    #[test]
    fn a_ratio_adds_before_it_divides() {
        let dates = window().window_dates();
        let mut delivery: Vec<DeliveryDay> = dates.iter().map(|date| delivery(*date, "100")).collect();
        delivery[0].spend_usd = d("900");
        let cohort: Vec<CohortDay> = dates.iter().map(|date| cohort(*date, Some(10), Some("50"))).collect();

        let measured = measure(&facts(Level::Campaign, delivery, cohort), &window(), ALL);

        // 700 revenue over 2,200 spend, not the mean of the daily ratios
        assert_eq!(measured.metrics.roas.value().unwrap().round_dp(4), d("0.3182"));
    }

    #[test]
    fn a_spend_day_without_a_cohort_row_makes_the_window_pending() {
        let (delivery, mut cohort) = full_window("100", 50, "70");
        cohort.remove(3);

        let measured = measure(&facts(Level::Campaign, delivery, cohort), &window(), ALL);

        assert_eq!(measured.metrics.roas, Derived::Pending);
        assert_eq!(measured.metrics.stability, Derived::Pending);
        assert!(measured.gates.has_pending);
        assert_eq!(measured.daily[3].roas, Derived::Pending);
    }

    #[test]
    fn a_missing_revenue_figure_is_pending_not_zero() {
        let (delivery, mut cohort) = full_window("100", 50, "70");
        cohort[5].ad_rev = None;

        let measured = measure(&facts(Level::Campaign, delivery, cohort), &window(), ALL);

        assert_eq!(measured.metrics.roas, Derived::Pending);
        assert_eq!(measured.metrics.cpi, Derived::Value(d("2")));
    }

    #[test]
    fn only_the_revenue_streams_of_the_monetization_are_read() {
        let (delivery, mut cohort) = full_window("100", 50, "70");
        cohort[2].iap_rev = None;
        cohort[2].sub_rev = None;
        let ads_only = RevenueStreams {
            ad: true,
            iap: false,
            sub: false,
        };

        let measured = measure(&facts(Level::Campaign, delivery, cohort), &window(), ads_only);

        assert_eq!(measured.metrics.roas, Derived::Value(d("0.7")));
    }

    #[test]
    fn a_creative_without_cohort_rows_is_platform_only() {
        let (delivery, _) = full_window("100", 50, "70");
        let measured = measure(&facts(Level::Creative, delivery, Vec::new()), &window(), ALL);

        assert!(measured.platform_only);
        assert_eq!(measured.metrics.roas, Derived::None);
        assert_eq!(measured.metrics.stability, Derived::None);
        // 14 x 40 click-through + 14 x 5 view-through installs
        assert_eq!(measured.metrics.platform_cpi, Derived::Value(d("1400") / d("630")));
        assert_eq!(measured.metrics.ct_cvr, Derived::Value(d("20")));
        assert_eq!(measured.metrics.link_ctr, Derived::Value(d("2")));
        assert_eq!(measured.metrics.hook_rate, Derived::Value(d("30")));
        assert!(!measured.gates.has_pending);
    }

    #[test]
    fn a_campaign_is_never_platform_only() {
        let (delivery, _) = full_window("100", 50, "70");
        let measured = measure(&facts(Level::Campaign, delivery, Vec::new()), &window(), ALL);

        assert!(!measured.platform_only);
        assert_eq!(measured.metrics.roas, Derived::Pending);
    }

    #[test]
    fn a_platform_without_hook_views_has_no_hook_rate() {
        let (mut delivery, _) = full_window("100", 50, "70");
        for row in &mut delivery {
            row.hook_views = None;
        }
        let measured = measure(&facts(Level::Creative, delivery, Vec::new()), &window(), ALL);

        assert_eq!(measured.metrics.hook_rate, Derived::None);
    }

    #[test]
    fn retention_is_none_until_adjust_returns_it_and_pending_when_partial() {
        let (delivery, mut cohort) = full_window("100", 50, "70");
        let none = measure(
            &facts(Level::Campaign, delivery.clone(), cohort.clone()),
            &window(),
            ALL,
        );
        assert_eq!(none.metrics.retention, Derived::None);

        for row in cohort.iter_mut().take(7) {
            row.retained_users = Some(10);
        }
        let partial = measure(
            &facts(Level::Campaign, delivery.clone(), cohort.clone()),
            &window(),
            ALL,
        );
        assert_eq!(partial.metrics.retention, Derived::Pending);

        for row in &mut cohort {
            row.retained_users = Some(10);
        }
        let complete = measure(&facts(Level::Campaign, delivery, cohort), &window(), ALL);
        // 140 retained of 700 installs
        assert_eq!(complete.metrics.retention, Derived::Value(d("20")));
    }

    #[test]
    fn cumulative_gate_inputs_cover_the_lookback_not_the_window() {
        let (mut delivery, mut cohort) = full_window("100", 50, "70");
        // Spend after the window, on days whose Cohort is not mature yet, still counts as days run and Spend.
        for offset in 1..=7 {
            let date = window().window_end() + chrono::Duration::days(offset);
            delivery.push(delivery_of(date, "100"));
            cohort.push(self::cohort(date, Some(50), Some("1")));
        }

        let measured = measure(&facts(Level::Campaign, delivery, cohort), &window(), ALL);

        assert_eq!(measured.gates.active_days, 21);
        assert_eq!(measured.gates.spend_usd, Reading::Known(d("2100")));
        assert_eq!(measured.gates.installs, Reading::Known(d("1050")));
    }

    fn delivery_of(date: NaiveDate, spend: &str) -> DeliveryDay {
        delivery(date, spend)
    }

    #[test]
    fn a_pending_install_day_keeps_the_installs_gate_pending() {
        let (delivery, mut cohort) = full_window("100", 50, "70");
        cohort[13].attributed_installs = None;

        let measured = measure(&facts(Level::Campaign, delivery, cohort), &window(), ALL);

        assert_eq!(measured.gates.installs, Reading::Pending);
    }

    #[test]
    fn a_platform_only_creative_counts_click_through_installs_for_g3() {
        let (delivery, _) = full_window("100", 50, "70");
        let measured = measure(&facts(Level::Creative, delivery, Vec::new()), &window(), ALL);

        assert_eq!(measured.gates.installs, Reading::Known(d("560")));
    }

    #[test]
    fn days_without_delivery_have_zero_spend_and_no_ratio() {
        let measured = measure(&facts(Level::Campaign, Vec::new(), Vec::new()), &window(), ALL);

        assert_eq!(measured.daily[0].spend_usd, Reading::ZERO);
        assert_eq!(measured.daily[0].roas, Derived::None);
        assert_eq!(measured.gates.active_days, 0);
    }
}
