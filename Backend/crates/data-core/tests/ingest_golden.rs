// Runs the golden fixtures of Backend/contracts/fixtures through the ingest framework: a minimal Meta row reader (the
// real per-platform mappers belong to CORE-002) feeds `finalize`, and the facts are compared with the hand-calculated
// `expected/fact_delivery_hourly.json` of each case. No service is needed.

use std::fs;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use data_core::ingest::account::resolve_account;
use data_core::ingest::finalize::finalize;
use data_core::ingest::rows::{DeliveryFact, FactRow, SourceRow};
use data_core::ingest::testing::{StaticAccounts, StaticFx, sample_message};
use rust_decimal::Decimal;
use serde_json::Value;

mod common;

fn fixture_dir(case: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures")
        .join(case)
}

fn read(path: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(path).unwrap_or_else(|err| panic!("{}: {err}", path.display()))).unwrap()
}

fn text(value: &Value, name: &str) -> String {
    value[name]
        .as_str()
        .unwrap_or_else(|| panic!("{name} is not a string in {value}"))
        .to_owned()
}

fn os_lookup(context: &Value) -> impl Fn(&str) -> Option<String> + '_ {
    move |campaign| {
        context["campaigns"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["external_id"] == campaign)
            .map(|entry| text(entry, "os"))
    }
}

fn fx_from(context: &Value) -> StaticFx {
    let mut fx = StaticFx::new();
    for rate in context["fx_rates"].as_array().unwrap() {
        fx = fx.with_rate(
            &text(rate, "source_currency"),
            &text(rate, "rate_date"),
            &text(rate, "rate"),
        );
    }
    fx
}

async fn facts_for(insights_path: &Path, context_path: &Path) -> Vec<DeliveryFact> {
    let context = read(context_path);
    let account = &context["ad_account"];
    let directory = StaticAccounts::new().with_account(
        &text(account, "platform_code"),
        &text(account, "external_id"),
        &text(account, "currency"),
        &text(account, "timezone"),
    );
    let resolved = resolve_account(
        &directory,
        &text(account, "platform_code"),
        &text(account, "external_id"),
    )
    .await
    .unwrap();
    let rows = common::read_meta_rows(&read(insights_path), &os_lookup(&context))
        .unwrap()
        .into_iter()
        .map(SourceRow::Delivery)
        .collect();
    let message = sample_message("meta", &text(account, "external_id"), "2026-12-12", false);
    let finalized = finalize(&message, &resolved, &fx_from(&context), rows).await.unwrap();
    finalized
        .rows
        .into_iter()
        .filter_map(|row| match row {
            FactRow::Delivery(fact) => Some(fact),
            _ => None,
        })
        .collect()
}

fn decimal(value: &Value) -> Decimal {
    Decimal::from_str(value.as_str().unwrap()).unwrap()
}

fn optional_count(value: &Value) -> Option<i64> {
    value.as_i64()
}

fn assert_matches_expected(case: &str, facts: &[DeliveryFact], expected: &Value) {
    let expected = expected.as_array().unwrap();
    assert_eq!(facts.len(), expected.len(), "{case}: row count");
    for (index, (fact, want)) in facts.iter().zip(expected).enumerate() {
        let at = format!("{case} row {index}");
        assert_eq!(
            fact.reporting_date.to_string(),
            text(want, "reporting_date"),
            "{at}: reporting_date"
        );
        assert_eq!(
            i64::from(fact.reporting_hour),
            want["reporting_hour"].as_i64().unwrap(),
            "{at}: reporting_hour"
        );
        assert_eq!(fact.platform_code, text(want, "platform_code"), "{at}: platform_code");
        assert_eq!(fact.ad_external_id, text(want, "ad_external_id"), "{at}: ad");
        assert_eq!(
            fact.campaign_external_id,
            text(want, "campaign_external_id"),
            "{at}: campaign"
        );
        assert_eq!(
            fact.os.map(|os| os.as_str().to_owned()),
            want["os"].as_str().map(str::to_owned),
            "{at}: os"
        );
        assert_eq!(
            fact.spend_original,
            decimal(&want["spend_original"]),
            "{at}: spend_original"
        );
        assert_eq!(
            fact.original_currency,
            text(want, "original_currency"),
            "{at}: currency"
        );
        assert_eq!(
            fact.fx_rate_applied,
            decimal(&want["fx_rate_applied"]),
            "{at}: fx_rate_applied"
        );
        assert_eq!(
            fact.fx_provisional,
            want["fx_provisional"].as_bool().unwrap(),
            "{at}: fx_provisional"
        );
        assert_eq!(fact.spend_usd, decimal(&want["spend_usd"]), "{at}: spend_usd");
        assert_eq!(
            Some(fact.impressions),
            optional_count(&want["impressions"]),
            "{at}: impressions"
        );
        assert_eq!(
            Some(fact.link_clicks),
            optional_count(&want["link_clicks"]),
            "{at}: link_clicks"
        );
        assert_eq!(
            Some(fact.all_clicks),
            optional_count(&want["all_clicks"]),
            "{at}: all_clicks"
        );
        assert_eq!(
            fact.click_through_installs,
            optional_count(&want["click_through_installs"]),
            "{at}: ct installs"
        );
        assert_eq!(
            fact.view_through_installs,
            optional_count(&want["view_through_installs"]),
            "{at}: vt installs"
        );
        assert_eq!(fact.hook_views, optional_count(&want["hook_views"]), "{at}: hook_views");
        assert_eq!(
            fact.video_plays,
            optional_count(&want["video_plays"]),
            "{at}: video_plays"
        );
    }
}

async fn check_case(case: &str) {
    let dir = fixture_dir(case);
    let facts = facts_for(&dir.join("input/meta_insights.json"), &dir.join("input/context.json")).await;
    assert_matches_expected(case, &facts, &read(&dir.join("expected/fact_delivery_hourly.json")));
}

fn unique_slots(facts: &[DeliveryFact]) -> usize {
    let mut slots: Vec<_> = facts
        .iter()
        .map(|fact| (fact.ad_external_id.clone(), fact.reporting_date, fact.reporting_hour))
        .collect();
    slots.sort();
    slots.dedup();
    slots.len()
}

#[tokio::test]
async fn ad_account_in_utc_minus_7_maps_to_utc_plus_7_hours() {
    check_case("ad-account-timezone-offset").await;
    let dir = fixture_dir("ad-account-timezone-offset");
    let facts = facts_for(&dir.join("input/meta_insights.json"), &dir.join("input/context.json")).await;
    let evening = facts
        .iter()
        .find(|fact| fact.spend_original == Decimal::from_str("3.10").unwrap())
        .unwrap();
    assert_eq!(
        (evening.reporting_date.to_string().as_str(), evening.reporting_hour),
        ("2026-12-13", 8)
    );
}

#[tokio::test]
async fn los_angeles_dst_start_2026_03_08_has_no_gap_and_no_duplicate() {
    check_case("dst-spring-forward-los-angeles").await;
    let dir = fixture_dir("dst-spring-forward-los-angeles");
    let facts = facts_for(&dir.join("input/meta_insights.json"), &dir.join("input/context.json")).await;
    assert_eq!(unique_slots(&facts), 5);
    let hours: Vec<u8> = facts.iter().map(|fact| fact.reporting_hour).collect();
    assert_eq!(hours, vec![14, 15, 16, 17, 18]);
}

#[tokio::test]
async fn los_angeles_dst_end_2026_11_01_keeps_both_occurrences_of_the_repeated_hour() {
    check_case("dst-fall-back-los-angeles").await;
    let dir = fixture_dir("dst-fall-back-los-angeles");
    let facts = facts_for(&dir.join("input/meta_insights.json"), &dir.join("input/context.json")).await;
    assert_eq!(unique_slots(&facts), 5);
    let repeated: Vec<_> = facts
        .iter()
        .filter(|fact| fact.spend_original == Decimal::from(7) || fact.spend_original == Decimal::from(8))
        .map(|fact| (fact.reporting_hour, fact.spend_original))
        .collect();
    assert_eq!(repeated, vec![(15, Decimal::from(7)), (16, Decimal::from(8))]);
}

#[tokio::test]
async fn vnd_delivery_at_23_45_stays_on_its_reporting_date_with_that_days_rate() {
    check_case("meta-vnd-delivery-2345").await;
}

#[tokio::test]
async fn provisional_rate_is_flagged_then_the_official_rate_replaces_it() {
    let dir = fixture_dir("provisional-fx-then-official");
    let insights = dir.join("input/step-1/meta_insights.json");

    let provisional = facts_for(&insights, &dir.join("input/step-1/context.json")).await;
    assert_matches_expected(
        "provisional-fx-then-official/step-1",
        &provisional,
        &read(&dir.join("expected/step-1/fact_delivery_hourly.json")),
    );
    assert!(provisional.iter().all(|fact| fact.fx_provisional));

    let official = facts_for(&insights, &dir.join("input/step-2/context.json")).await;
    assert_matches_expected(
        "provisional-fx-then-official/step-2",
        &official,
        &read(&dir.join("expected/step-2/fact_delivery_hourly.json")),
    );
    assert!(official.iter().all(|fact| !fact.fx_provisional));
}
