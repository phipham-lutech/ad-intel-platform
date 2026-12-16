// Spend revisions (spec 9.3): a stored Spend that changes inside the 30 day window is logged and announced. The first
// test replays the golden case spend-revision-t5 through the real finalize step and the writer.

mod common;
mod writer_support;

use std::path::Path;

use data_core::ingest::account::AccountContext;
use data_core::ingest::finalize::finalize;
use data_core::ingest::rows::{NormalizedBatch, SourceRow};
use data_core::ingest::testing::{StaticFx, message_for_payload};
use serde_json::Value;
use writer_support::*;

const FIXTURE_ACCOUNT: &str = "act_9900000061001";

fn fixture(path: &str) -> Value {
    let full = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures/spend-revision-t5")
        .join(path);
    serde_json::from_str(&std::fs::read_to_string(&full).unwrap_or_else(|err| panic!("{}: {err}", full.display())))
        .unwrap()
}

async fn fixture_batch(account: &AccountContext, step: &str, fetched_at: &str) -> NormalizedBatch {
    let insights = fixture(&format!("input/{step}/meta_insights.json"));
    let rows = common::read_meta_rows(&insights, &|_| Some("android".to_owned())).unwrap();
    let bytes = serde_json::to_vec(&insights).unwrap();
    let message = message_for_payload("meta", FIXTURE_ACCOUNT, "delivery", "2026-12-08", false, &bytes);
    let mut value = serde_json::to_value(&message).unwrap();
    value["fetched_at"] = serde_json::json!(fetched_at);
    let message = serde_json::from_value(value).unwrap();
    let finalized = finalize(
        &message,
        account,
        &StaticFx::new(),
        rows.into_iter().map(SourceRow::Delivery).collect(),
    )
    .await
    .unwrap();
    NormalizedBatch {
        message,
        account: account.clone(),
        rows: finalized.rows,
        warnings: finalized.warnings,
        fx_provisional: finalized.fx_provisional,
    }
}

async fn revisions(db: &TestDb) -> Vec<(String, String, String)> {
    sqlx::query_as(
        "SELECT reporting_date::text, old_spend_usd::text, new_spend_usd::text FROM spend_revisions ORDER BY id",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

async fn events(db: &TestDb) -> Vec<Value> {
    let payloads: Vec<Value> = sqlx::query_scalar("SELECT payload FROM event_outbox ORDER BY id")
        .fetch_all(&db.pool)
        .await
        .unwrap();
    payloads
}

#[tokio::test]
async fn golden_spend_revision_t5_records_one_revision_and_one_event_then_stays_quiet() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db
        .seed_account("meta", FIXTURE_ACCOUNT, "USD", "Asia/Ho_Chi_Minh")
        .await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "9900000062001", Some(app)).await;
    // 2026-12-13 is five days after the Reporting Date 2026-12-08: T-5.
    let writer = writer_at(&db, "2026-12-13T10:00:00+07:00");

    writer
        .write_batch(
            &fixture_batch(&account, "step-1", "2026-12-09T09:00:00+07:00").await,
            None,
        )
        .await
        .unwrap();
    assert_eq!(
        revisions(&db).await,
        Vec::<(String, String, String)>::new(),
        "a first write is not a revision"
    );
    assert!(events(&db).await.is_empty());

    writer
        .write_batch(
            &fixture_batch(&account, "step-2", "2026-12-13T09:00:00+07:00").await,
            None,
        )
        .await
        .unwrap();
    assert_eq!(db.spend_of("2026-12-08", 11, "9900000063001").await, Some(dec("52.5")));
    let expected = fixture("expected/step-2/spend_revisions.json");
    let expected = &expected.as_array().unwrap()[0];
    let stored = revisions(&db).await;
    assert_eq!(stored.len(), 1);
    assert_eq!(stored[0].0, expected["reporting_date"]);
    assert_eq!(dec(&stored[0].1), dec(expected["old_spend_usd"].as_str().unwrap()));
    assert_eq!(dec(&stored[0].2), dec(expected["new_spend_usd"].as_str().unwrap()));

    let announced = events(&db).await;
    assert_eq!(announced.len(), 1);
    let expected_events = fixture("expected/step-2/events.json");
    let expected_event = &expected_events.as_array().unwrap()[0];
    assert_eq!(announced[0]["type"], expected_event["type"]);
    assert_eq!(announced[0]["reporting_date"], expected_event["reporting_date"]);
    assert_eq!(
        announced[0]["ad_account_id"],
        account.ad_account_id.unwrap().to_string()
    );
    assert_eq!(announced[0]["platform_code"], "meta");
    assert_eq!(dec(announced[0]["old_spend_usd"].as_str().unwrap()), dec("100"));
    assert_eq!(dec(announced[0]["new_spend_usd"].as_str().unwrap()), dec("112.5"));
    assert_eq!(announced[0]["app_ids"], serde_json::json!([app.to_string()]));
    let parsed: contracts::events_v1::Event = serde_json::from_value(announced[0].clone()).expect("events.v1 payload");
    assert!(matches!(parsed, contracts::events_v1::Event::SpendRevised(_)));

    // Step 3 pulls the same payload again: facts, revisions and events stay as they are.
    let report = writer
        .write_batch(
            &fixture_batch(&account, "step-3", "2026-12-13T09:30:00+07:00").await,
            None,
        )
        .await
        .unwrap();
    assert_eq!((report.updated, report.revisions), (0, 0));
    assert_eq!(revisions(&db).await.len(), 1);
    assert_eq!(events(&db).await.len(), 1);
    db.drop_database().await;
}

#[tokio::test]
async fn only_reporting_dates_from_t_minus_30_to_yesterday_count_as_revisions() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, "2026-12-14T10:00:00+07:00");
    let days = ["2026-12-14", "2026-12-13", "2026-11-14", "2026-11-13"];
    let first: Vec<_> = days.iter().map(|day| fact("ad-1", day, 5, "10")).collect();
    writer
        .write_batch(&batch(&account, "p1", "2026-12-14T09:00:00+07:00", first), None)
        .await
        .unwrap();

    let second: Vec<_> = days.iter().map(|day| fact("ad-1", day, 5, "12")).collect();
    writer
        .write_batch(&batch(&account, "p2", "2026-12-14T09:30:00+07:00", second), None)
        .await
        .unwrap();

    let dates: Vec<String> = revisions(&db).await.into_iter().map(|row| row.0).collect();
    assert_eq!(
        dates,
        vec!["2026-11-14".to_owned(), "2026-12-13".to_owned()],
        "T-1 and T-30 count, T-0 and T-31 do not"
    );
    assert_eq!(db.count("event_outbox").await, 2);
    db.drop_database().await;
}

#[tokio::test]
async fn a_row_that_appears_in_a_synced_hour_is_new_data_not_a_revision() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, "2026-12-14T10:00:00+07:00");
    writer
        .write_batch(
            &batch(
                &account,
                "p1",
                "2026-12-13T09:00:00+07:00",
                vec![fact("ad-1", "2026-12-12", 5, "10")],
            ),
            None,
        )
        .await
        .unwrap();

    let grown = vec![
        fact("ad-1", "2026-12-12", 5, "10"),
        fact("ad-2", "2026-12-12", 5, "4"),
        fact("ad-1", "2026-12-12", 6, "3"),
    ];
    writer
        .write_batch(&batch(&account, "p2", "2026-12-13T09:30:00+07:00", grown), None)
        .await
        .unwrap();

    assert!(revisions(&db).await.is_empty());
    assert!(events(&db).await.is_empty());
    db.drop_database().await;
}

#[tokio::test]
async fn a_revision_is_measured_on_the_changed_rows_even_when_the_batch_also_adds_rows() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, "2026-12-14T10:00:00+07:00");
    writer
        .write_batch(
            &batch(
                &account,
                "p1",
                "2026-12-13T09:00:00+07:00",
                vec![fact("ad-1", "2026-12-12", 5, "10"), fact("ad-1", "2026-12-12", 6, "20")],
            ),
            None,
        )
        .await
        .unwrap();

    let second = vec![
        fact("ad-1", "2026-12-12", 5, "11"),
        fact("ad-1", "2026-12-12", 6, "20"),
        fact("ad-2", "2026-12-12", 7, "50"),
    ];
    writer
        .write_batch(&batch(&account, "p2", "2026-12-13T09:30:00+07:00", second), None)
        .await
        .unwrap();

    let stored = revisions(&db).await;
    assert_eq!(stored.len(), 1);
    assert_eq!(
        (dec(&stored[0].1), dec(&stored[0].2)),
        (dec("30"), dec("31")),
        "the new ad's 50 is not an adjustment"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn adjustments_that_cancel_out_leave_the_day_total_unchanged_and_record_nothing() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, "2026-12-14T10:00:00+07:00");
    let first = vec![fact("ad-1", "2026-12-12", 5, "10"), fact("ad-1", "2026-12-12", 6, "20")];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:00:00+07:00", first), None)
        .await
        .unwrap();

    let swapped = vec![fact("ad-1", "2026-12-12", 5, "15"), fact("ad-1", "2026-12-12", 6, "15")];
    let report = writer
        .write_batch(&batch(&account, "p2", "2026-12-13T09:30:00+07:00", swapped), None)
        .await
        .unwrap();

    assert_eq!(report.updated, 2);
    assert!(
        revisions(&db).await.is_empty(),
        "spend_revisions requires old and new to differ"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_revision_caused_by_a_new_fx_rate_alone_is_not_a_spend_revision() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "VND", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, "2026-12-14T10:00:00+07:00");
    let provisional = || {
        let mut row = fact("ad-1", "2026-12-12", 5, "39.5257");
        row.spend_original = dec("1000000");
        row.original_currency = "VND".to_owned();
        row.fx_rate_applied = dec("25300");
        row.fx_provisional = true;
        row
    };
    writer
        .write_batch(
            &batch(&account, "p1", "2026-12-13T09:00:00+07:00", vec![provisional()]),
            None,
        )
        .await
        .unwrap();

    let mut official = provisional();
    official.fx_rate_applied = dec("25400");
    official.fx_provisional = false;
    official.spend_usd = dec("39.3701");
    let report = writer
        .write_batch(
            &batch(&account, "p2", "2026-12-13T09:30:00+07:00", vec![official]),
            None,
        )
        .await
        .unwrap();

    assert_eq!(report.updated, 1, "the row takes the official rate");
    assert_eq!(db.spend_of("2026-12-12", 5, "ad-1").await, Some(dec("39.3701")));
    assert!(
        revisions(&db).await.is_empty(),
        "the platform reported the same Spend; only the FX Rate moved"
    );
    db.drop_database().await;
}
