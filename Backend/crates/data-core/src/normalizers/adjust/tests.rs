use std::str::FromStr;

use contracts::ingest_raw_v1::IngestRaw;
use rust_decimal::Decimal;
use serde_json::{Value, json};

use crate::ingest::account::AccountContext;
use crate::ingest::mmp::{SourceActiveRevenueRow, SourceCohortRow, SourceSkanRow};
use crate::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use crate::ingest::rows::SourceRow;
use crate::ingest::testing::message_for_payload;

use super::*;

const TOKEN: &str = "demo_adjust_token_puzzle_android";

fn dec(text: &str) -> Decimal {
    Decimal::from_str(text).unwrap()
}

fn date(text: &str) -> NaiveDate {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

fn message(kind: &str, fetched_at: &str) -> IngestRaw {
    let mut value =
        serde_json::to_value(message_for_payload("adjust", TOKEN, kind, "2026-12-13", false, b"{}")).unwrap();
    value["fetched_at"] = json!(fetched_at);
    serde_json::from_value(value).unwrap()
}

fn run(
    normalizer: &dyn Normalizer,
    kind: &str,
    fetched_at: &str,
    payload: &Value,
) -> Result<Vec<SourceRow>, NormalizeError> {
    normalizer.normalize(&NormalizeInput {
        message: &message(kind, fetched_at),
        account: &AccountContext::adjust(TOKEN),
        payload,
    })
}

fn cohorts(payload: &Value) -> Vec<SourceCohortRow> {
    let rows = run(
        &AdjustCohortNormalizer::new(AdjustSettings::default()),
        "cohort",
        "2026-12-13T00:10:00+07:00",
        payload,
    )
    .unwrap();
    rows.into_iter()
        .map(|row| match row {
            SourceRow::Cohort(row) => *row,
            other => panic!("cohort row expected, got {other:?}"),
        })
        .collect()
}

fn skans(payload: &Value) -> Vec<SourceSkanRow> {
    let rows = run(
        &AdjustSkanNormalizer::new(),
        "skan",
        "2026-12-13T00:10:00+07:00",
        payload,
    )
    .unwrap();
    rows.into_iter()
        .map(|row| match row {
            SourceRow::Skan(row) => row,
            other => panic!("SKAN row expected, got {other:?}"),
        })
        .collect()
}

fn active(payload: &Value) -> Vec<SourceActiveRevenueRow> {
    let rows = run(
        &AdjustActiveRevenueNormalizer::new(),
        "active_ad_revenue",
        "2026-12-13T00:10:00+07:00",
        payload,
    )
    .unwrap();
    rows.into_iter()
        .map(|row| match row {
            SourceRow::ActiveRevenue(row) => row,
            other => panic!("active revenue row expected, got {other:?}"),
        })
        .collect()
}

fn base_row(day: &str) -> Value {
    json!({"day": day, "campaign_id_network": "9900000032002", "app_token": TOKEN, "os_name": "android"})
}

#[test]
fn a_cohort_is_finalized_from_the_day_the_window_ends() {
    let fetched = date("2026-12-13");
    assert!(
        !is_finalized(date("2026-10-15"), fetched, 60),
        "59 days old is still pulled"
    );
    assert!(
        is_finalized(date("2026-10-14"), fetched, 60),
        "the pull at day 60 is the last one"
    );
    assert!(
        is_finalized(date("2026-10-13"), fetched, 60),
        "61 days old is past the window"
    );
    assert!(!is_finalized(date("2026-12-13"), fetched, 60));
    assert!(is_finalized(date("2026-11-13"), fetched, 30), "the window is a setting");
}

#[test]
fn finalized_follows_the_reporting_date_of_the_fetch_not_the_utc_date() {
    let mut row = base_row("2026-10-14");
    row["installs"] = json!("5");
    let payload = json!({"rows": [row]});
    let normalizer = AdjustCohortNormalizer::new(AdjustSettings::default());
    // 2026-12-12 20:30 UTC is already 2026-12-13 in UTC+7: 60 days after the install day.
    let late = run(&normalizer, "cohort", "2026-12-12T20:30:00Z", &payload).unwrap();
    // 2026-12-12 16:30 UTC is 2026-12-12 23:30 in UTC+7: still day 59.
    let early = run(&normalizer, "cohort", "2026-12-12T16:30:00Z", &payload).unwrap();
    let flag = |rows: &[SourceRow]| match &rows[0] {
        SourceRow::Cohort(row) => row.finalized,
        other => panic!("{other:?}"),
    };
    assert!(flag(&late));
    assert!(!flag(&early));
}

#[test]
fn a_smaller_window_setting_finalizes_younger_cohorts() {
    let payload = json!({"rows": [base_row("2026-11-12")]});
    let normalizer = AdjustCohortNormalizer::new(AdjustSettings {
        cohort_max_window_days: 30,
    });
    let rows = run(&normalizer, "cohort", "2026-12-13T00:10:00+07:00", &payload).unwrap();
    assert!(matches!(&rows[0], SourceRow::Cohort(row) if row.finalized));
}

#[test]
fn the_names_the_adjust_client_requests_are_read_like_the_fixture_names() {
    let mut row = base_row("2026-12-11");
    row["installs"] = json!("150");
    row["ad_revenue_total_d1"] = json!("20.00");
    row["revenue_total_d1"] = json!("0");
    row["subscription_revenue_total_d3"] = json!(null);
    row["retained_users_d7"] = json!("40");
    let read = &cohorts(&json!({"rows": [row]}))[0];
    assert_eq!(read.ad_rev.values()[1], Some(dec("20.00")));
    assert_eq!(read.iap_rev.values()[1], Some(dec("0")));
    assert_eq!(read.sub_rev.values()[2], None);
    assert_eq!(read.retention.values()[3], Some(dec("40")));
}

#[test]
fn creative_ids_missing_app_tokens_and_os_case_are_handled() {
    let mut with_creative = base_row("2026-12-11");
    with_creative["creative_id_network"] = json!("cr-1");
    with_creative["os_name"] = json!("Android");
    let mut no_token = base_row("2026-12-11");
    no_token.as_object_mut().unwrap().remove("app_token");
    no_token["creative_id_network"] = json!("");
    let rows = cohorts(&json!({"rows": [with_creative, no_token]}));
    assert_eq!(rows[0].creative_external_id.as_deref(), Some("cr-1"));
    assert_eq!(rows[0].os.as_deref(), Some("android"));
    assert_eq!(rows[1].creative_external_id, None, "a blank creative id is no creative");
    assert_eq!(
        rows[1].adjust_app_token, TOKEN,
        "the message account is the token when the row has none"
    );
}

#[test]
fn skan_columns_in_a_cohort_payload_never_count_as_installs() {
    let mut row = base_row("2026-12-10");
    row["installs"] = json!("10");
    row["skad_installs"] = json!("7");
    row["skad_revenue"] = json!("7.50");
    let read = &cohorts(&json!({"rows": [row]}))[0];
    assert_eq!(read.attributed_installs, Some(10));
    let mut only_skan = base_row("2026-12-10");
    only_skan["skad_installs"] = json!("7");
    assert_eq!(cohorts(&json!({"rows": [only_skan]}))[0].attributed_installs, None);
}

#[test]
fn a_row_the_normalizer_cannot_read_fails_the_message_with_the_row_and_column() {
    let normalizer = AdjustCohortNormalizer::new(AdjustSettings::default());
    let at = "2026-12-13T00:10:00+07:00";
    let mut no_campaign = base_row("2026-12-11");
    no_campaign.as_object_mut().unwrap().remove("campaign_id_network");
    let err = run(
        &normalizer,
        "cohort",
        at,
        &json!({"rows": [base_row("2026-12-11"), no_campaign]}),
    )
    .unwrap_err();
    assert!(
        err.detail.contains("row 1") && err.detail.contains("campaign_id_network"),
        "{}",
        err.detail
    );

    let mut bad_number = base_row("2026-12-11");
    bad_number["installs"] = json!("lots");
    assert!(run(&normalizer, "cohort", at, &json!({"rows": [bad_number]})).is_err());
    assert!(run(&normalizer, "cohort", at, &json!({"rows": ["x"]})).is_err());
    assert!(run(&normalizer, "cohort", at, &json!({"data": []})).is_err());
    assert!(run(&normalizer, "cohort", "2026-02-31T00:10:00+07:00", &json!({"rows": []})).is_err());
}

#[test]
fn active_revenue_keeps_zero_and_leaves_out_what_adjust_did_not_send() {
    let mut zero = base_row("2026-12-12");
    zero["ad_revenue"] = json!("0");
    let mut some = base_row("2026-12-12");
    some["campaign_id_network"] = json!("9900000032003");
    some["ad_revenue"] = json!("12.3400");
    let mut pending = base_row("2026-12-12");
    pending["campaign_id_network"] = json!("9900000032004");
    let mut cohort_only = base_row("2026-12-12");
    cohort_only["campaign_id_network"] = json!("9900000032005");
    cohort_only["ad_revenue_d0"] = json!("3");
    let rows = active(&json!({"rows": [zero, some, pending, cohort_only]}));
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].ad_rev, dec("0"));
    assert_eq!(rows[0].revenue_date, date("2026-12-12"));
    assert_eq!(rows[1].ad_rev.to_string(), "12.3400");
    assert_eq!(rows[1].campaign_external_id, "9900000032003");
}

fn skan_line(day: &str, campaign: &str, value: Option<&str>, installs: Option<&str>, revenue: Option<&str>) -> Value {
    let mut row = base_row(day);
    row["campaign_id_network"] = json!(campaign);
    row["os_name"] = json!("ios");
    if let Some(value) = value {
        row["conversion_value"] = json!(value);
    }
    if let Some(installs) = installs {
        row["skad_installs"] = json!(installs);
    }
    if let Some(revenue) = revenue {
        row["skad_revenue"] = json!(revenue);
    }
    row
}

#[test]
fn skan_lines_of_one_postback_day_and_campaign_are_summed_per_conversion_value() {
    let payload = json!({"rows": [
        skan_line("2026-12-12", "c1", Some("0"), Some("2"), Some("0")),
        skan_line("2026-12-12", "c2", Some("1"), Some("4"), None),
        skan_line("2026-12-12", "c1", Some("5"), Some("3"), Some("4.50")),
        skan_line("2026-12-12", "c1", Some("5"), Some("1"), Some("1.50")),
        skan_line("2026-12-13", "c1", Some("0"), Some("9"), None),
    ]});
    let rows = skans(&payload);
    assert_eq!(
        rows.len(),
        3,
        "c1 on 12-12, c2 on 12-12, c1 on 12-13, in order of first appearance"
    );
    assert_eq!(rows[0].campaign_external_id, "c1");
    assert_eq!(rows[0].installs, 6);
    assert_eq!(
        serde_json::to_value(&rows[0].conversion_values).unwrap(),
        json!({"0": 2, "5": 4})
    );
    assert_eq!(rows[0].revenue_estimated, Some(dec("6.00")));
    assert!(rows[0].estimated);
    assert_eq!(rows[0].os.as_deref(), Some("ios"));
    assert_eq!(rows[1].campaign_external_id, "c2");
    assert_eq!(
        rows[1].revenue_estimated, None,
        "no revenue figure at all stays Pending"
    );
    assert_eq!(rows[2].postback_date, date("2026-12-13"));
}

#[test]
fn skan_lines_without_a_figure_are_skipped_and_without_a_conversion_value_still_count() {
    let payload = json!({"rows": [
        skan_line("2026-12-12", "c1", Some("0"), None, None),
        skan_line("2026-12-12", "c2", None, Some("5"), None),
        skan_line("2026-12-12", "c3", Some("2"), None, Some("1.25")),
    ]});
    let rows = skans(&payload);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].campaign_external_id, "c2");
    assert_eq!(rows[0].installs, 5);
    assert!(rows[0].conversion_values.is_empty());
    assert_eq!(rows[1].installs, 0);
    assert_eq!(rows[1].revenue_estimated, Some(dec("1.25")));
}

#[test]
fn an_empty_skan_report_gives_no_rows() {
    assert!(skans(&json!({"rows": [], "warnings": []})).is_empty());
}

#[test]
fn a_country_cohort_reads_the_country_code_and_files_an_unknown_one_under_zz() {
    let payload = json!({"rows": [
        {"day": "2026-12-12", "app_token": TOKEN, "os_name": "android", "campaign_id_network": "net-1",
         "country_code": "us", "installs": "3", "ad_revenue_total_d0": "1.25"},
        {"day": "2026-12-12", "app_token": TOKEN, "os_name": "android", "campaign_id_network": "net-1",
         "country_code": "unknown", "installs": "0"},
        {"day": "2026-12-12", "app_token": TOKEN, "os_name": "android", "campaign_id_network": "net-2"}
    ]});
    let rows = run(
        &AdjustCohortNormalizer::by_country(AdjustSettings::default()),
        "cohort_country",
        "2026-12-13T00:10:00+07:00",
        &payload,
    )
    .unwrap();
    let countries: Vec<_> = rows
        .iter()
        .map(|row| match row {
            SourceRow::Cohort(row) => (row.country_code.clone(), row.attributed_installs),
            other => panic!("cohort row expected, got {other:?}"),
        })
        .collect();
    assert_eq!(
        countries,
        vec![
            (Some("US".to_owned()), Some(3)),
            (Some("ZZ".to_owned()), Some(0)),
            (Some("ZZ".to_owned()), None)
        ]
    );
}

#[test]
fn a_plain_cohort_never_carries_a_country() {
    let payload = json!({"rows": [{"day": "2026-12-12", "app_token": TOKEN, "os_name": "android",
        "campaign_id_network": "net-1", "country_code": "US", "installs": "3"}]});
    assert_eq!(cohorts(&payload)[0].country_code, None);
}
