// Runs the Adjust golden fixtures of Backend/contracts/fixtures through the registered Adjust normalizers and the ingest
// framework, and compares the facts with the hand-calculated expected files. No service is needed.

use std::fs;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use contracts::ingest_raw_v1::IngestRawKind;
use data_core::ingest::account::AccountContext;
use data_core::ingest::finalize::finalize;
use data_core::ingest::mmp::{CohortFact, SkanFact};
use data_core::ingest::normalizer::{NormalizeInput, NormalizerRegistry};
use data_core::ingest::rows::FactRow;
use data_core::ingest::testing::{StaticFx, message_for_payload};
use data_core::normalizers::adjust::{AdjustSettings, register};
use rust_decimal::Decimal;
use serde_json::{Value, json};

const FETCHED_AT_NOTE: &str = "message_for_payload stamps fetched_at 2026-12-13T00:10:00+07:00";

fn fixture(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures")
        .join(path)
}

fn read(path: &str) -> Value {
    let full = fixture(path);
    serde_json::from_str(&fs::read_to_string(&full).unwrap_or_else(|err| panic!("{}: {err}", full.display()))).unwrap()
}

fn registry() -> NormalizerRegistry {
    let mut registry = NormalizerRegistry::new();
    register(&mut registry, AdjustSettings::default());
    registry
}

async fn facts(kind: IngestRawKind, payload: &Value) -> Vec<FactRow> {
    let token = payload["rows"]
        .as_array()
        .and_then(|rows| rows.first())
        .and_then(|row| row["app_token"].as_str())
        .unwrap_or("demo_adjust_token_puzzle_android")
        .to_owned();
    let bytes = serde_json::to_vec(payload).unwrap();
    let message = message_for_payload("adjust", &token, kind.as_str(), "2026-12-13", false, &bytes);
    let account = AccountContext::adjust(&token);
    let normalizer = registry().get("adjust", kind).expect("adjust normalizer registered");
    let rows = normalizer
        .normalize(&NormalizeInput {
            message: &message,
            account: &account,
            payload,
        })
        .unwrap();
    finalize(&message, &account, &StaticFx::new(), rows).await.unwrap().rows
}

fn cohort_facts(rows: Vec<FactRow>) -> Vec<CohortFact> {
    rows.into_iter()
        .map(|row| match row {
            FactRow::Cohort(fact) => *fact,
            other => panic!("expected a cohort fact, got {other:?}"),
        })
        .collect()
}

fn skan_facts(rows: Vec<FactRow>) -> Vec<SkanFact> {
    rows.into_iter()
        .map(|row| match row {
            FactRow::Skan(fact) => fact,
            other => panic!("expected a SKAN fact, got {other:?}"),
        })
        .collect()
}

fn os_of_campaign(context: &Value, campaign: &str) -> String {
    context["campaigns"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["external_id"] == campaign)
        .and_then(|entry| entry["os"].as_str())
        .unwrap_or_else(|| panic!("campaign {campaign} is not in the context"))
        .to_owned()
}

fn decimal(text: &str) -> Decimal {
    Decimal::from_str(text).unwrap()
}

fn assert_age_map(at: &str, got: &Value, want: &Value) {
    let got = got.as_object().unwrap_or_else(|| panic!("{at}: not an object"));
    let want = want.as_object().unwrap();
    assert_eq!(got.len(), want.len(), "{at}: keys {got:?} vs {want:?}");
    for (key, want_value) in want {
        let got_value = got.get(key).unwrap_or_else(|| panic!("{at}: missing key {key}"));
        match (got_value, want_value) {
            (Value::Null, Value::Null) => {}
            (Value::String(have), Value::String(expected)) => {
                assert_eq!(decimal(have), decimal(expected), "{at}: {key}");
            }
            _ => panic!("{at}: {key} is {got_value} but the fixture says {want_value}"),
        }
    }
}

fn assert_cohort_matches(case: &str, context: &Value, facts: &[CohortFact], expected: &Value) {
    let expected = expected.as_array().unwrap();
    assert_eq!(facts.len(), expected.len(), "{case}: row count ({FETCHED_AT_NOTE})");
    for (index, (fact, want)) in facts.iter().zip(expected).enumerate() {
        let at = format!("{case} row {index}");
        assert_eq!(
            fact.install_date.to_string(),
            want["install_date"].as_str().unwrap(),
            "{at}: date"
        );
        assert_eq!(
            fact.campaign_external_id,
            want["campaign_external_id"].as_str().unwrap(),
            "{at}: campaign"
        );
        assert_eq!(
            fact.creative_external_id.as_deref(),
            want["creative_external_id"].as_str(),
            "{at}: creative"
        );
        assert_eq!(
            fact.os.map(|os| os.as_str().to_owned()),
            Some(os_of_campaign(context, &fact.campaign_external_id)),
            "{at}: os"
        );
        assert_eq!(want["is_skan"], json!(false), "{at}: fixture is_skan");
        assert_eq!(
            fact.attributed_installs,
            want["attributed_installs"].as_i64(),
            "{at}: installs"
        );
        assert_age_map(&format!("{at} ad_rev"), &fact.ad_rev.to_json(), &want["ad_rev"]);
        assert_age_map(&format!("{at} iap_rev"), &fact.iap_rev.to_json(), &want["iap_rev"]);
        assert_age_map(&format!("{at} sub_rev"), &fact.sub_rev.to_json(), &want["sub_rev"]);
        assert_age_map(
            &format!("{at} retention"),
            &fact.retention.to_json(),
            &want["retention"],
        );
        assert_eq!(fact.mmp_clicks, want["mmp_clicks"].as_i64(), "{at}: mmp_clicks");
        assert_eq!(
            fact.mmp_impressions,
            want["mmp_impressions"].as_i64(),
            "{at}: mmp_impressions"
        );
        assert_eq!(fact.finalized, want["finalized"].as_bool().unwrap(), "{at}: finalized");
    }
}

#[tokio::test]
async fn adjust_null_versus_zero_fixture_keeps_pending_and_zero_apart() {
    let case = "adjust-null-vs-zero";
    let context = read(&format!("{case}/input/context.json"));
    let report = read(&format!("{case}/input/adjust_report.json"));
    let expected = read(&format!("{case}/expected/fact_cohort_daily.json"));

    let rows = cohort_facts(facts(IngestRawKind::Cohort, &report).await);
    assert_cohort_matches(case, &context, &rows, &expected);

    let pending = &rows[0];
    assert_eq!(pending.attributed_installs, None, "no installs yet is Pending, not 0");
    assert!(pending.ad_rev.values().iter().all(Option::is_none));
    let zero = &rows[2];
    assert_eq!(zero.attributed_installs, Some(0), "Adjust confirmed 0 installs");
    assert_eq!(
        zero.ad_rev.values()[2],
        Some(decimal("0")),
        "confirmed zero revenue is a value"
    );
    assert_eq!(
        zero.ad_rev.values()[3],
        None,
        "an age Adjust has not reached stays Pending"
    );
    let partial = &rows[1];
    assert_eq!(
        partial.ad_rev.values()[2],
        None,
        "an explicit null from Adjust is Pending"
    );
    assert_eq!(
        partial.iap_rev.values()[1],
        Some(decimal("0")),
        "a Zero stays Zero next to a Pending"
    );
}

#[tokio::test]
async fn ios_skan_fixture_lands_only_in_the_skan_fact_and_never_in_the_cohort() {
    let case = "ios-skan-late-48h";
    for step in ["step-1", "step-2"] {
        let context = read(&format!("{case}/input/{step}/context.json"));
        let report = read(&format!("{case}/input/{step}/adjust_report.json"));
        let skan = read(&format!("{case}/input/{step}/adjust_skan_report.json"));

        let cohort = cohort_facts(facts(IngestRawKind::Cohort, &report).await);
        let expected_cohort = read(&format!("{case}/expected/{step}/fact_cohort_daily.json"));
        assert_cohort_matches(&format!("{case} {step}"), &context, &cohort, &expected_cohort);

        let skan_rows = facts(IngestRawKind::Skan, &skan).await;
        let expected_skan = read(&format!("{case}/expected/{step}/fact_skan_daily.json"));
        let skan_rows = skan_facts(skan_rows);
        let expected_skan = expected_skan.as_array().unwrap();
        assert_eq!(skan_rows.len(), expected_skan.len(), "{case} {step}: SKAN row count");
        for (fact, want) in skan_rows.iter().zip(expected_skan) {
            assert_eq!(fact.postback_date.to_string(), want["postback_date"].as_str().unwrap());
            assert_eq!(
                fact.campaign_external_id,
                want["campaign_external_id"].as_str().unwrap()
            );
            assert_eq!(fact.installs, want["installs"].as_i64().unwrap());
            assert_eq!(
                serde_json::to_value(&fact.conversion_values).unwrap(),
                want["conversion_values"]
            );
            assert_eq!(
                fact.revenue_estimated,
                Some(decimal(want["revenue_estimated"].as_str().unwrap()))
            );
            assert_eq!(fact.estimated, want["estimated"].as_bool().unwrap());
        }
    }
}

#[tokio::test]
async fn the_late_skan_postbacks_do_not_change_the_cohort_installs() {
    let case = "ios-skan-late-48h";
    let step_1 = cohort_facts(
        facts(
            IngestRawKind::Cohort,
            &read(&format!("{case}/input/step-1/adjust_report.json")),
        )
        .await,
    );
    let step_2 = cohort_facts(
        facts(
            IngestRawKind::Cohort,
            &read(&format!("{case}/input/step-2/adjust_report.json")),
        )
        .await,
    );
    assert_eq!(step_1[0].attributed_installs, Some(9));
    assert_eq!(
        step_2[0].attributed_installs,
        Some(10),
        "the Adjust value, not 10 + 7 SKAN installs"
    );
}

#[tokio::test]
async fn a_creative_report_without_creative_ids_yields_nothing() {
    let report = read("creative-platform-only/input/adjust_creative_report.json");
    assert!(facts(IngestRawKind::Cohort, &report).await.is_empty());
}

#[test]
fn every_adjust_kind_has_a_normalizer() {
    let registry = registry();
    assert_eq!(registry.len(), 3);
    for kind in [
        IngestRawKind::Cohort,
        IngestRawKind::ActiveAdRevenue,
        IngestRawKind::Skan,
    ] {
        assert!(registry.get("adjust", kind).is_some(), "{kind} has no normalizer");
    }
    assert!(registry.get("adjust", IngestRawKind::Delivery).is_none());
    assert!(registry.get("meta", IngestRawKind::Cohort).is_none());
}
