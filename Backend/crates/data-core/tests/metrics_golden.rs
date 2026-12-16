use std::collections::BTreeMap;

use data_core::metrics::{
    CohortTotals, DeliveryTotals, Derived, Ratio, Reading, RevenueKind, acceleration, cpc, cpi, cpm, ct_cvr, hook_rate,
    hook_rates_by_platform, ipm, link_ctr, ltv, mmp_cvr, platform_cpi, roas, velocity,
};
use rust_decimal::Decimal;

fn d(text: &str) -> Decimal {
    text.parse().unwrap()
}

fn k(text: &str) -> Reading {
    Reading::Known(d(text))
}

fn v(text: &str) -> Derived {
    Derived::Value(d(text))
}

type DeliveryFormula = fn(&DeliveryTotals) -> Derived;
type CrossFormula = fn(&DeliveryTotals, &CohortTotals) -> Derived;

fn delivery() -> DeliveryTotals {
    DeliveryTotals {
        spend_usd: k("250"),
        impressions: k("100000"),
        link_clicks: k("2500"),
        click_through_installs: k("400"),
        view_through_installs: k("600"),
        hook_views: k("30000"),
    }
}

fn cohort() -> CohortTotals {
    CohortTotals {
        attributed_installs: k("800"),
        ad_revenue: k("120"),
        iap_revenue: k("80"),
        sub_revenue: k("50"),
        counted_revenue: k("160"),
    }
}

#[test]
fn golden_cpm() {
    assert_eq!(cpm(&delivery()), v("2.5"));
}

#[test]
fn golden_link_ctr() {
    assert_eq!(link_ctr(&delivery()), v("2.5"));
}

#[test]
fn golden_cpc() {
    assert_eq!(cpc(&delivery()), v("0.1"));
}

#[test]
fn golden_ct_cvr() {
    assert_eq!(ct_cvr(&delivery()), v("16"));
}

#[test]
fn golden_mmp_cvr() {
    assert_eq!(mmp_cvr(&delivery(), &cohort()), v("32"));
}

#[test]
fn golden_ipm() {
    assert_eq!(ipm(&delivery(), &cohort()), v("8"));
}

#[test]
fn golden_cpi() {
    assert_eq!(cpi(&delivery(), &cohort()), v("0.3125"));
}

#[test]
fn golden_platform_cpi() {
    assert_eq!(platform_cpi(&delivery()), v("0.25"));
}

#[test]
fn golden_roas_for_every_revenue_kind() {
    assert_eq!(roas(RevenueKind::All, &cohort(), &delivery()), v("1"));
    assert_eq!(roas(RevenueKind::Ad, &cohort(), &delivery()), v("0.48"));
    assert_eq!(roas(RevenueKind::Iap, &cohort(), &delivery()), v("0.32"));
    assert_eq!(roas(RevenueKind::Sub, &cohort(), &delivery()), v("0.2"));
    assert_eq!(roas(RevenueKind::Counted, &cohort(), &delivery()), v("0.64"));
}

#[test]
fn golden_ltv_for_every_revenue_kind() {
    assert_eq!(ltv(RevenueKind::All, &cohort()), v("0.3125"));
    assert_eq!(ltv(RevenueKind::Ad, &cohort()), v("0.15"));
    assert_eq!(ltv(RevenueKind::Iap, &cohort()), v("0.1"));
    assert_eq!(ltv(RevenueKind::Sub, &cohort()), v("0.0625"));
}

#[test]
fn golden_hook_rate() {
    assert_eq!(hook_rate(&delivery()), v("30"));
}

#[test]
fn golden_velocity_and_acceleration() {
    let series = [v("1"), v("3"), v("6"), v("10")];
    assert_eq!(velocity(&series), vec![Derived::None, v("2"), v("3"), v("4")]);
    assert_eq!(
        acceleration(&series),
        vec![Derived::None, Derived::None, v("1"), v("1")]
    );
}

#[test]
fn velocity_goes_negative_when_the_metric_falls() {
    assert_eq!(velocity(&[v("10"), v("4")]), vec![Derived::None, v("-6")]);
}

#[test]
fn velocity_of_short_series_has_no_defined_entry() {
    assert_eq!(velocity(&[]), Vec::<Derived>::new());
    assert_eq!(velocity(&[v("5")]), vec![Derived::None]);
    assert_eq!(acceleration(&[v("5"), v("6")]), vec![Derived::None, Derived::None]);
}

#[test]
fn velocity_keeps_pending_distinct_from_zero_and_none() {
    let series = [v("1"), Derived::Pending, v("5"), v("5")];
    assert_eq!(
        velocity(&series),
        vec![Derived::None, Derived::Pending, Derived::Pending, v("0")]
    );
    assert_eq!(
        acceleration(&series),
        vec![Derived::None, Derived::Pending, Derived::Pending, Derived::Pending]
    );
}

#[test]
fn velocity_over_an_undefined_day_is_none() {
    let series = [v("1"), Derived::None, v("5")];
    assert_eq!(velocity(&series), vec![Derived::None, Derived::None, Derived::None]);
}

#[test]
fn velocity_pending_wins_over_undefined() {
    let series = [Derived::Pending, Derived::None, v("5")];
    assert_eq!(velocity(&series), vec![Derived::None, Derived::Pending, Derived::None]);
}

#[test]
fn repeating_decimal_is_not_rounded_by_the_library() {
    let totals = DeliveryTotals {
        spend_usd: k("100"),
        impressions: k("3000"),
        ..delivery()
    };
    let Derived::Value(value) = cpm(&totals) else {
        panic!("expected a value");
    };
    assert_eq!(value.round_dp(6), d("33.333333"));
    assert!(value.scale() > 6);
}

#[test]
fn aggregation_adds_numerators_and_denominators_before_dividing() {
    let cheap = DeliveryTotals {
        spend_usd: k("10"),
        impressions: k("100000"),
        ..delivery()
    };
    let costly = DeliveryTotals {
        spend_usd: k("100"),
        impressions: k("1000"),
        ..delivery()
    };
    let total: DeliveryTotals = [cheap, costly].into_iter().sum();
    assert_eq!(total.spend_usd, k("110"));
    assert_eq!(total.impressions, k("101000"));
    let Derived::Value(value) = cpm(&total) else {
        panic!("expected a value");
    };
    assert_eq!(value.round_dp(6), d("1.089109"));
    let mean_of_ratios = (d("0.1") + d("100")) / d("2");
    assert_ne!(value.round_dp(6), mean_of_ratios.round_dp(6));
}

#[test]
fn aggregation_of_cohort_totals_sums_every_revenue_source() {
    let day1 = cohort();
    let day2 = CohortTotals {
        attributed_installs: k("200"),
        ad_revenue: k("30"),
        iap_revenue: k("0"),
        sub_revenue: k("10"),
        counted_revenue: k("38.5"),
    };
    let total: CohortTotals = [day1, day2].into_iter().sum();
    assert_eq!(total.attributed_installs, k("1000"));
    assert_eq!(ltv(RevenueKind::Ad, &total), v("0.15"));
    assert_eq!(ltv(RevenueKind::Iap, &total), v("0.08"));
    assert_eq!(ltv(RevenueKind::All, &total), v("0.29"));
    assert_eq!(ltv(RevenueKind::Counted, &total), v("0.1985"));
}

#[test]
fn one_pending_row_makes_the_whole_aggregate_pending() {
    let pending_day = CohortTotals {
        attributed_installs: Reading::Pending,
        ..cohort()
    };
    let total: CohortTotals = [cohort(), pending_day].into_iter().sum();
    assert_eq!(total.attributed_installs, Reading::Pending);
    assert_eq!(cpi(&delivery(), &total), Derived::Pending);
    assert_eq!(ltv(RevenueKind::Ad, &total), Derived::Pending);
}

#[test]
fn empty_aggregate_has_zero_denominators_and_so_no_value() {
    let total: DeliveryTotals = std::iter::empty().sum();
    assert_eq!(cpm(&total), Derived::None);
    assert_eq!(link_ctr(&total), Derived::None);
    let cohorts: CohortTotals = std::iter::empty().sum();
    assert_eq!(ltv(RevenueKind::All, &cohorts), Derived::None);
}

#[test]
fn ct_cvr_never_exceeds_100_when_view_through_exceeds_link_clicks() {
    let totals = DeliveryTotals {
        link_clicks: k("100"),
        click_through_installs: k("50"),
        view_through_installs: k("200"),
        ..delivery()
    };
    assert_eq!(ct_cvr(&totals), v("50"));
    assert_eq!(platform_cpi(&totals), v("1"));
}

#[test]
fn ct_cvr_ignores_view_through_for_every_click_through_not_above_link_clicks() {
    for link_clicks in [1_i64, 7, 100, 2500] {
        for click_through in 0..=link_clicks.min(60) {
            let totals = DeliveryTotals {
                link_clicks: Reading::Known(Decimal::from(link_clicks)),
                click_through_installs: Reading::Known(Decimal::from(click_through)),
                view_through_installs: Reading::Known(Decimal::from(link_clicks * 10)),
                ..delivery()
            };
            let Derived::Value(value) = ct_cvr(&totals) else {
                panic!("expected a value for {click_through}/{link_clicks}");
            };
            assert!(value <= d("100"), "{click_through}/{link_clicks} gave {value}");
            assert!(value >= Decimal::ZERO);
        }
    }
}

#[test]
fn ct_cvr_reports_raw_ratio_when_click_through_exceeds_link_clicks() {
    let totals = DeliveryTotals {
        link_clicks: k("100"),
        click_through_installs: k("120"),
        ..delivery()
    };
    assert_eq!(ct_cvr(&totals), v("120"));
}

#[test]
fn ct_cvr_aggregate_of_view_through_heavy_rows_stays_within_100() {
    let rows = [
        DeliveryTotals {
            link_clicks: k("100"),
            click_through_installs: k("100"),
            view_through_installs: k("900"),
            ..delivery()
        },
        DeliveryTotals {
            link_clicks: k("10"),
            click_through_installs: k("0"),
            view_through_installs: k("50"),
            ..delivery()
        },
    ];
    let total: DeliveryTotals = rows.into_iter().sum();
    let Derived::Value(value) = ct_cvr(&total) else {
        panic!("expected a value");
    };
    assert!(value <= d("100"));
}

#[test]
fn zero_denominator_gives_none_not_zero() {
    let none_delivery = DeliveryTotals {
        impressions: k("0"),
        link_clicks: k("0"),
        click_through_installs: k("0"),
        view_through_installs: k("0"),
        ..delivery()
    };
    let no_installs = CohortTotals {
        attributed_installs: k("0"),
        ..cohort()
    };
    assert_eq!(cpm(&none_delivery), Derived::None);
    assert_eq!(link_ctr(&none_delivery), Derived::None);
    assert_eq!(cpc(&none_delivery), Derived::None);
    assert_eq!(ct_cvr(&none_delivery), Derived::None);
    assert_eq!(platform_cpi(&none_delivery), Derived::None);
    assert_eq!(hook_rate(&none_delivery), Derived::None);
    assert_eq!(mmp_cvr(&none_delivery, &cohort()), Derived::None);
    assert_eq!(ipm(&none_delivery, &cohort()), Derived::None);
    assert_eq!(cpi(&delivery(), &no_installs), Derived::None);
    for kind in [RevenueKind::All, RevenueKind::Ad, RevenueKind::Iap, RevenueKind::Sub] {
        assert_eq!(ltv(kind, &no_installs), Derived::None);
    }
    let no_spend = DeliveryTotals {
        spend_usd: k("0"),
        ..delivery()
    };
    assert_eq!(roas(RevenueKind::All, &cohort(), &no_spend), Derived::None);
}

#[test]
fn zero_numerator_gives_zero_not_pending() {
    let silent = DeliveryTotals {
        spend_usd: k("0"),
        click_through_installs: k("0"),
        view_through_installs: k("0"),
        hook_views: k("0"),
        ..delivery()
    };
    let no_installs = CohortTotals {
        attributed_installs: k("0"),
        ..cohort()
    };
    let no_revenue = CohortTotals {
        ad_revenue: k("0"),
        iap_revenue: k("0"),
        sub_revenue: k("0"),
        ..cohort()
    };
    assert_eq!(cpm(&silent), v("0"));
    assert_eq!(cpc(&silent), Derived::Value(Decimal::ZERO));
    assert_eq!(ct_cvr(&silent), v("0"));
    assert_eq!(hook_rate(&silent), v("0"));
    assert_eq!(cpi(&silent, &cohort()), v("0"));
    assert_eq!(mmp_cvr(&delivery(), &no_installs), v("0"));
    assert_eq!(ipm(&delivery(), &no_installs), v("0"));
    assert_eq!(roas(RevenueKind::All, &no_revenue, &delivery()), v("0"));
    assert_eq!(ltv(RevenueKind::All, &no_revenue), v("0"));
}

fn delivery_with(slot: usize) -> DeliveryTotals {
    let mut totals = delivery();
    let pending = Reading::Pending;
    match slot {
        0 => totals.spend_usd = pending,
        1 => totals.impressions = pending,
        2 => totals.link_clicks = pending,
        3 => totals.click_through_installs = pending,
        4 => totals.view_through_installs = pending,
        _ => totals.hook_views = pending,
    }
    totals
}

fn cohort_with(slot: usize) -> CohortTotals {
    let mut totals = cohort();
    let pending = Reading::Pending;
    match slot {
        0 => totals.attributed_installs = pending,
        1 => totals.ad_revenue = pending,
        2 => totals.iap_revenue = pending,
        _ => totals.sub_revenue = pending,
    }
    totals
}

#[test]
fn pending_input_gives_pending_in_every_delivery_only_function() {
    let formulas: [(&str, DeliveryFormula, &[usize]); 6] = [
        ("cpm", cpm, &[0, 1]),
        ("link_ctr", link_ctr, &[1, 2]),
        ("cpc", cpc, &[0, 2]),
        ("ct_cvr", ct_cvr, &[2, 3]),
        ("platform_cpi", platform_cpi, &[0, 3, 4]),
        ("hook_rate", hook_rate, &[1, 5]),
    ];
    for (name, formula, slots) in formulas {
        for slot in slots {
            let result = formula(&delivery_with(*slot));
            assert_eq!(result, Derived::Pending, "{name} with pending slot {slot}");
        }
    }
}

#[test]
fn pending_input_gives_pending_in_every_cross_source_function() {
    let formulas: [(&str, CrossFormula, &[usize], &[usize]); 3] = [
        ("mmp_cvr", mmp_cvr, &[2], &[0]),
        ("ipm", ipm, &[1], &[0]),
        ("cpi", cpi, &[0], &[0]),
    ];
    for (name, formula, delivery_slots, cohort_slots) in formulas {
        for slot in delivery_slots {
            assert_eq!(
                formula(&delivery_with(*slot), &cohort()),
                Derived::Pending,
                "{name} delivery slot {slot}"
            );
        }
        for slot in cohort_slots {
            assert_eq!(
                formula(&delivery(), &cohort_with(*slot)),
                Derived::Pending,
                "{name} cohort slot {slot}"
            );
        }
    }
}

#[test]
fn pending_revenue_or_installs_gives_pending_roas_and_ltv() {
    let kinds = [(RevenueKind::Ad, 1), (RevenueKind::Iap, 2), (RevenueKind::Sub, 3)];
    for (kind, slot) in kinds {
        assert_eq!(roas(kind, &cohort_with(slot), &delivery()), Derived::Pending);
        assert_eq!(ltv(kind, &cohort_with(slot)), Derived::Pending);
        assert_eq!(ltv(kind, &cohort_with(0)), Derived::Pending);
        assert_eq!(roas(kind, &cohort(), &delivery_with(0)), Derived::Pending);
    }
    for slot in 1..=3 {
        assert_eq!(
            roas(RevenueKind::All, &cohort_with(slot), &delivery()),
            Derived::Pending
        );
        assert_eq!(ltv(RevenueKind::All, &cohort_with(slot)), Derived::Pending);
    }
    assert_eq!(ltv(RevenueKind::All, &cohort_with(0)), Derived::Pending);
    assert_eq!(roas(RevenueKind::All, &cohort(), &delivery_with(0)), Derived::Pending);
}

#[test]
fn pending_revenue_of_another_source_does_not_block_a_single_source_ratio() {
    assert_eq!(ltv(RevenueKind::Ad, &cohort_with(2)), v("0.15"));
    assert_eq!(roas(RevenueKind::Sub, &cohort_with(1), &delivery()), v("0.2"));
}

#[test]
fn pending_is_never_a_zero_value() {
    let pending_installs = CohortTotals {
        attributed_installs: Reading::Pending,
        ..cohort()
    };
    assert_ne!(cpi(&delivery(), &pending_installs), v("0"));
    assert_ne!(cpi(&delivery(), &pending_installs), Derived::None);
    let zero_installs = CohortTotals {
        attributed_installs: k("0"),
        ..cohort()
    };
    assert_ne!(cpi(&delivery(), &zero_installs), Derived::Pending);
    assert_ne!(Reading::Pending, Reading::ZERO);
}

#[test]
fn pending_wins_over_a_zero_denominator() {
    let totals = DeliveryTotals {
        link_clicks: k("0"),
        ..delivery()
    };
    let pending_installs = CohortTotals {
        attributed_installs: Reading::Pending,
        ..cohort()
    };
    assert_eq!(mmp_cvr(&totals, &pending_installs), Derived::Pending);
    let pending_clicks = DeliveryTotals {
        link_clicks: Reading::Pending,
        ..delivery()
    };
    let zero_installs = CohortTotals {
        attributed_installs: k("0"),
        ..cohort()
    };
    assert_eq!(mmp_cvr(&pending_clicks, &zero_installs), Derived::Pending);
}

#[test]
fn reading_from_option_maps_null_to_pending() {
    assert_eq!(Reading::from_option(None), Reading::Pending);
    assert_eq!(Reading::from_option(Some(d("0"))), Reading::ZERO);
    assert_eq!(Reading::from(d("4")), k("4"));
}

#[test]
fn ratio_evaluates_with_a_scale() {
    let ratio = Ratio {
        numerator: k("1"),
        denominator: k("8"),
    };
    assert_eq!(ratio.evaluate(d("100")), v("12.5"));
    assert_eq!(
        Ratio {
            numerator: k("1"),
            denominator: k("0")
        }
        .evaluate(d("100")),
        Derived::None
    );
}

#[test]
fn hook_rate_is_computed_per_ad_platform_and_never_across_them() {
    let meta_a = DeliveryTotals {
        impressions: k("1000"),
        hook_views: k("300"),
        ..delivery()
    };
    let meta_b = DeliveryTotals {
        impressions: k("1000"),
        hook_views: k("100"),
        ..delivery()
    };
    let tiktok = DeliveryTotals {
        impressions: k("500"),
        hook_views: k("250"),
        ..delivery()
    };
    let google = DeliveryTotals {
        impressions: k("800"),
        hook_views: Reading::Pending,
        ..delivery()
    };
    let rates = hook_rates_by_platform([
        ("meta", meta_a),
        ("tiktok", tiktok),
        ("meta", meta_b),
        ("google", google),
    ]);
    let expected = BTreeMap::from([("google", Derived::Pending), ("meta", v("20")), ("tiktok", v("50"))]);
    assert_eq!(rates, expected);
}

#[test]
fn hook_rate_by_platform_of_no_rows_is_empty() {
    let rates = hook_rates_by_platform(Vec::<(&str, DeliveryTotals)>::new());
    assert!(rates.is_empty());
}

#[test]
fn derived_exposes_its_state() {
    assert_eq!(v("3").value(), Some(d("3")));
    assert_eq!(Derived::Pending.value(), None);
    assert_eq!(Derived::None.value(), None);
    assert!(Derived::Pending.is_pending());
    assert!(!Derived::None.is_pending());
    assert!(!v("0").is_pending());
}
