// Runs every golden fixture of Backend/contracts/fixtures that carries an Ad Platform payload through the real Meta,
// Google and TikTok normalizers and the whole ingest pipeline (zstd payload, contract check, normalizer, UTC+7, FX),
// then compares the facts with the hand-calculated `expected/fact_delivery_hourly.json` of the case. No service needed.
//
// The normalizers read what the payload says and never look up the Campaign, so `os` stays empty here; the writer takes
// App and OS from the Campaign row. The fixtures keep that mapping in `context.json`, so it is not compared.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;

use async_trait::async_trait;
use data_core::ingest::normalizer::NormalizerRegistry;
use data_core::ingest::rows::{DeliveryFact, FactRow};
use data_core::ingest::store::{ObjectStoreError, RawObjectStore};
use data_core::ingest::testing::{StaticAccounts, StaticFx, compress, message_for_payload};
use data_core::ingest::{Pipeline, PipelineLimits};
use data_core::normalizers::register_ad_platform_normalizers;
use rust_decimal::Decimal;
use serde_json::Value;

const PAYLOAD_FILES: [(&str, &str); 3] = [
    ("meta", "meta_insights.json"),
    ("google", "google_search_response.json"),
    ("tiktok", "tiktok_report.json"),
];

struct Case {
    name: String,
    source: &'static str,
    context: PathBuf,
    payload: PathBuf,
    expected: PathBuf,
}

#[derive(Default)]
struct MemoryObjects {
    objects: HashMap<String, Vec<u8>>,
}

#[async_trait]
impl RawObjectStore for MemoryObjects {
    async fn get(&self, key: &str, _max_bytes: usize) -> Result<Vec<u8>, ObjectStoreError> {
        self.objects.get(key).cloned().ok_or(ObjectStoreError::NotFound)
    }
}

fn fixtures_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/fixtures")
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

fn decimal(value: &Value) -> Decimal {
    Decimal::from_str(value.as_str().unwrap()).unwrap()
}

fn sorted_entries(dir: &Path) -> Vec<PathBuf> {
    let mut entries: Vec<PathBuf> = fs::read_dir(dir)
        .unwrap_or_else(|err| panic!("{}: {err}", dir.display()))
        .map(|entry| entry.unwrap().path())
        .collect();
    entries.sort();
    entries
}

// A case is either flat (`input/`, `expected/`) or a sequence (`input/step-N/`, `expected/step-N/`). A step that brings
// no payload of its own (an FX or mapping event) re-reads the payload of the closest earlier step, as the README says.
fn cases() -> Vec<Case> {
    let mut found = Vec::new();
    for case_dir in sorted_entries(&fixtures_root())
        .into_iter()
        .filter(|path| path.is_dir())
    {
        let name = case_dir.file_name().unwrap().to_string_lossy().into_owned();
        let input = case_dir.join("input");
        if !input.is_dir() {
            continue;
        }
        let steps: Vec<PathBuf> = sorted_entries(&input)
            .into_iter()
            .filter(|path| path.is_dir())
            .collect();
        let mut stages = vec![(name.clone(), input.clone(), case_dir.join("expected"))];
        for step in &steps {
            let step_name = step.file_name().unwrap().to_string_lossy().into_owned();
            stages.push((
                format!("{name}/{step_name}"),
                step.clone(),
                case_dir.join("expected").join(&step_name),
            ));
        }
        let mut last_payload: Option<(&'static str, PathBuf)> = None;
        for (label, stage_input, expected) in stages {
            let own = PAYLOAD_FILES
                .iter()
                .find(|(_, file)| stage_input.join(file).is_file())
                .map(|(source, file)| (*source, stage_input.join(file)));
            if own.is_some() {
                last_payload = own.clone();
            }
            let payload = own.or_else(|| {
                last_payload
                    .clone()
                    .filter(|_| stage_input != input && stage_input.join("context.json").is_file())
            });
            if let Some((source, payload)) = payload
                && expected.join("fact_delivery_hourly.json").is_file()
            {
                found.push(Case {
                    name: label,
                    source,
                    context: stage_input.join("context.json"),
                    payload,
                    expected: expected.join("fact_delivery_hourly.json"),
                });
            }
        }
    }
    found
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

async fn facts_of(case: &Case) -> Vec<DeliveryFact> {
    let context = read(&case.context);
    let account = &context["ad_account"];
    let account_id = text(account, "external_id");
    let bytes = fs::read(&case.payload).unwrap();
    let message = message_for_payload(case.source, &account_id, "delivery", "2026-12-12", false, &bytes);

    let mut objects = MemoryObjects::default();
    objects.objects.insert(message.r2_key.to_string(), compress(&bytes));
    let accounts = StaticAccounts::new().with_account(
        &text(account, "platform_code"),
        &account_id,
        &text(account, "currency"),
        &text(account, "timezone"),
    );
    let mut registry = NormalizerRegistry::new();
    register_ad_platform_normalizers(&mut registry);
    let pipeline = Pipeline::new(
        Arc::new(objects),
        Arc::new(accounts),
        Arc::new(fx_from(&context)),
        registry,
        PipelineLimits::default(),
    );
    let batch = pipeline
        .process(&serde_json::to_string(&message).unwrap())
        .await
        .unwrap_or_else(|err| panic!("{}: {err}", case.name));
    batch.rows.iter().filter_map(FactRow::as_delivery).cloned().collect()
}

fn count(value: &Value) -> Option<i64> {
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
        assert_eq!(fact.os, None, "{at}: the normalizer does not resolve the OS");
        assert!(!fact.hourly_unavailable, "{at}: hourly_unavailable");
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
        assert_eq!(Some(fact.impressions), count(&want["impressions"]), "{at}: impressions");
        assert_eq!(Some(fact.link_clicks), count(&want["link_clicks"]), "{at}: link_clicks");
        assert_eq!(Some(fact.all_clicks), count(&want["all_clicks"]), "{at}: all_clicks");
        assert_eq!(
            fact.click_through_installs,
            count(&want["click_through_installs"]),
            "{at}: click_through_installs"
        );
        assert_eq!(
            fact.view_through_installs,
            count(&want["view_through_installs"]),
            "{at}: view_through_installs"
        );
        assert_eq!(fact.hook_views, count(&want["hook_views"]), "{at}: hook_views");
        assert_eq!(fact.video_plays, count(&want["video_plays"]), "{at}: video_plays");
    }
}

async fn check(name: &str) {
    let matching: Vec<Case> = cases().into_iter().filter(|case| case.name == name).collect();
    assert_eq!(matching.len(), 1, "{name}: expected exactly one platform payload");
    let case = &matching[0];
    let facts = facts_of(case).await;
    assert_matches_expected(&case.name, &facts, &read(&case.expected));
}

#[tokio::test]
async fn every_golden_fixture_with_an_ad_platform_payload_produces_the_expected_facts() {
    let all = cases();
    let names: Vec<&str> = all.iter().map(|case| case.name.as_str()).collect();
    for required in [
        "meta-vnd-delivery-2345",
        "google-cost-micros",
        "view-through-exceeds-clicks",
        "ad-account-timezone-offset",
        "dst-spring-forward-los-angeles",
        "dst-fall-back-los-angeles",
        "provisional-fx-then-official/step-1",
        "provisional-fx-then-official/step-2",
        "spend-revision-t5/step-1",
        "spend-revision-t5/step-2",
        "spend-revision-t5/step-3",
        "campaign-without-app-id/step-1",
        "campaign-without-app-id/step-2",
    ] {
        assert!(
            names.contains(&required),
            "fixture {required} was not discovered: {names:?}"
        );
    }
    for case in &all {
        let facts = facts_of(case).await;
        assert_matches_expected(&case.name, &facts, &read(&case.expected));
    }
}

#[tokio::test]
async fn meta_vnd_delivery_at_23_45_stays_on_its_reporting_date_with_that_days_rate() {
    check("meta-vnd-delivery-2345").await;
    let case = &cases()
        .into_iter()
        .find(|case| case.name == "meta-vnd-delivery-2345")
        .unwrap();
    let facts = facts_of(case).await;
    let late = facts
        .iter()
        .find(|fact| fact.spend_original == Decimal::from(1_523_000))
        .unwrap();
    assert_eq!(
        (late.reporting_date.to_string().as_str(), late.reporting_hour),
        ("2026-12-12", 23)
    );
    assert_eq!(late.spend_usd, Decimal::from_str("59.9606").unwrap());
    let next_day = facts
        .iter()
        .find(|fact| fact.spend_original == Decimal::from(750_000))
        .unwrap();
    assert_eq!(
        (next_day.reporting_date.to_string().as_str(), next_day.reporting_hour),
        ("2026-12-13", 0)
    );
    assert_eq!(next_day.fx_rate_applied, Decimal::from(25_420));
}

#[tokio::test]
async fn google_cost_micros_is_exact_to_six_places_and_rounds_to_four_in_usd() {
    check("google-cost-micros").await;
    let case = &cases()
        .into_iter()
        .find(|case| case.name == "google-cost-micros")
        .unwrap();
    let facts = facts_of(case).await;
    let spend: Vec<(String, String)> = facts
        .iter()
        .map(|fact| (fact.spend_original.to_string(), fact.spend_usd.to_string()))
        .collect();
    assert_eq!(
        spend,
        vec![
            ("12.345678".to_owned(), "12.3457".to_owned()),
            ("7.000005".to_owned(), "7.0000".to_owned()),
            ("0.999999".to_owned(), "1.0000".to_owned()),
            ("0.000000".to_owned(), "0.0000".to_owned()),
            ("0.123456".to_owned(), "0.1235".to_owned()),
        ]
    );
    assert!(facts.iter().all(|fact| fact.spend_usd.scale() == 4));
    assert!(facts.iter().all(|fact| {
        fact.click_through_installs.is_none()
            && fact.view_through_installs.is_none()
            && fact.hook_views.is_none()
            && fact.video_plays.is_none()
            && fact.all_clicks == fact.link_clicks
    }));
}

#[tokio::test]
async fn view_through_installs_are_kept_apart_from_click_through_installs() {
    check("view-through-exceeds-clicks").await;
    let case = &cases()
        .into_iter()
        .find(|case| case.name == "view-through-exceeds-clicks")
        .unwrap();
    let facts = facts_of(case).await;
    let first = &facts[0];
    assert_eq!(
        (
            first.link_clicks,
            first.all_clicks,
            first.click_through_installs,
            first.view_through_installs
        ),
        (20, 25, Some(12), Some(35))
    );
}

#[tokio::test]
async fn tiktok_campaign_without_an_app_id_still_stores_its_spend() {
    check("campaign-without-app-id/step-1").await;
}
