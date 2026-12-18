// The MMP writer against a real Postgres: Adjust cohort, active ad revenue and SKAN batches land in their own fact
// table, keep Pending apart from zero, leave unchanged rows alone, stamp the watermark of their day and kind, and skip
// a batch fetched before the one already stored.

mod writer_support;

use std::collections::BTreeMap;

use contracts::ingest_raw_v1::IngestRaw;
use data_core::ingest::account::AccountContext;
use data_core::ingest::mmp::{ActiveRevenueFact, AgeSeries, CohortFact, SkanFact};
use data_core::ingest::rows::{FactRow, NormalizedBatch, Os};
use data_core::ingest::sink::BatchSink;
use data_core::ingest::testing::message_for_payload;
use data_core::writer::PgMmpWriter;
use rust_decimal::Decimal;
use sqlx::types::Uuid;
use writer_support::*;

const TOKEN: &str = "tok_puzzle";

struct Seeded {
    db: TestDb,
    app: Uuid,
    campaign: Uuid,
}

async fn seed(url: &str) -> Seeded {
    let db = TestDb::create(url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    sqlx::query("INSERT INTO adjust_app_map (app_id, adjust_app_token) VALUES ($1, $2)")
        .bind(app)
        .bind(TOKEN)
        .execute(&db.pool)
        .await
        .unwrap();
    let campaign = db.seed_campaign(&account, "camp-1", Some(app)).await;
    Seeded { db, app, campaign }
}

fn message(kind: &str, day: &str, payload: &str, fetched_at: &str) -> IngestRaw {
    let message = message_for_payload("adjust", TOKEN, kind, day, false, payload.as_bytes());
    let mut value = serde_json::to_value(&message).unwrap();
    value["fetched_at"] = serde_json::json!(fetched_at);
    serde_json::from_value(value).unwrap()
}

fn batch(message: IngestRaw, rows: Vec<FactRow>) -> NormalizedBatch {
    NormalizedBatch {
        message,
        account: AccountContext::adjust(TOKEN),
        rows,
        warnings: Vec::new(),
        fx_provisional: false,
    }
}

fn series(values: [Option<&str>; 6]) -> AgeSeries {
    AgeSeries::from_values(values.map(|value| value.map(dec)))
}

fn cohort(campaign: &str, installs: Option<i64>, ad_rev_d0: Option<&str>) -> FactRow {
    FactRow::Cohort(Box::new(CohortFact {
        install_date: date("2026-12-10"),
        adjust_app_token: TOKEN.to_owned(),
        os: Some(Os::Android),
        campaign_external_id: campaign.to_owned(),
        creative_external_id: None,
        attributed_installs: installs,
        ad_rev: series([ad_rev_d0, Some("0"), None, None, None, None]),
        iap_rev: series([Some("0"); 6]),
        sub_rev: series([None; 6]),
        retention: series([Some("1"), None, None, None, None, None]),
        mmp_clicks: Some(40),
        mmp_impressions: None,
        finalized: false,
        country_code: None,
    }))
}

fn country_cohort(country: &str, installs: i64) -> FactRow {
    let FactRow::Cohort(mut fact) = cohort("camp-1", Some(installs), Some("1.5")) else {
        unreachable!()
    };
    fact.country_code = Some(country.to_owned());
    FactRow::Cohort(fact)
}

async fn stored_countries(db: &TestDb, campaign: Uuid) -> Vec<(String, Option<i64>)> {
    sqlx::query_as(
        "SELECT country_code, attributed_installs FROM fact_cohort_country_daily \
         WHERE install_date = '2026-12-10' AND campaign_id = $1 ORDER BY country_code",
    )
    .bind(campaign)
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

type StoredCohort = (
    Option<i64>,
    Option<String>,
    Option<String>,
    Option<String>,
    Option<i64>,
    bool,
);

async fn stored_cohort(db: &TestDb, campaign: Uuid) -> Option<StoredCohort> {
    sqlx::query_as(
        "SELECT attributed_installs, ad_rev->>'d0', ad_rev->>'d1', ad_rev->>'d3', mmp_impressions, finalized \
         FROM fact_cohort_daily WHERE install_date = '2026-12-10' AND campaign_id = $1 AND creative_id IS NULL",
    )
    .bind(campaign)
    .fetch_optional(&db.pool)
    .await
    .unwrap()
}

async fn watermark(db: &TestDb, kind: &str, day: &str) -> Option<(String, Option<String>)> {
    sqlx::query_as(
        "SELECT status, payload_sha256 FROM ingestion_watermarks \
         WHERE source = 'adjust' AND adjust_app_token = $1 AND kind = $2 AND reporting_date = $3::date \
           AND reporting_hour = 0",
    )
    .bind(TOKEN)
    .bind(kind)
    .bind(day)
    .fetch_optional(&db.pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_cohort_batch_lands_with_pending_kept_apart_from_zero_and_marks_its_day_ok() {
    let Some(url) = database_url() else { return };
    let Seeded { db, app, campaign } = seed(&url).await;
    let writer = PgMmpWriter::new(db.pool.clone());

    let first = batch(
        message("cohort", "2026-12-10", "p1", "2026-12-14T23:30:00+07:00"),
        vec![cohort("camp-1", Some(12), Some("3.5"))],
    );
    let report = writer.write_batch(&first).await.unwrap();

    assert_eq!(
        (report.matched, report.unmatched, report.written, report.stale),
        (1, 0, 1, false)
    );
    assert_eq!(
        stored_cohort(&db, campaign).await,
        Some((
            Some(12),
            Some("3.5".to_owned()),
            Some("0".to_owned()),
            None,
            None,
            false
        )),
        "a Pending age and a Pending count stay NULL, a zero stays zero"
    );
    let (app_id, os): (Uuid, String) =
        sqlx::query_as("SELECT app_id, os FROM fact_cohort_daily WHERE campaign_id = $1")
            .bind(campaign)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!((app_id, os.as_str()), (app, "android"));
    assert_eq!(
        watermark(&db, "cohort", "2026-12-10").await,
        Some(("ok".to_owned(), Some(first.message.sha256.to_string())))
    );
    assert_eq!(db.count("fact_skan_daily").await, 0);
    db.drop_database().await;
}

#[tokio::test]
async fn the_same_figures_again_change_nothing_and_new_figures_replace_the_row() {
    let Some(url) = database_url() else { return };
    let Seeded { db, campaign, .. } = seed(&url).await;
    let writer = PgMmpWriter::new(db.pool.clone());

    let rows = || vec![cohort("camp-1", Some(12), Some("3.5"))];
    writer
        .write_batch(&batch(
            message("cohort", "2026-12-10", "p1", "2026-12-14T23:30:00+07:00"),
            rows(),
        ))
        .await
        .unwrap();
    let again = writer
        .write_batch(&batch(
            message("cohort", "2026-12-10", "p1", "2026-12-15T00:30:00+07:00"),
            rows(),
        ))
        .await
        .unwrap();
    assert_eq!(
        (again.matched, again.written),
        (1, 0),
        "an unchanged row is not updated"
    );

    let moved = writer
        .write_batch(&batch(
            message("cohort", "2026-12-10", "p2", "2026-12-15T01:30:00+07:00"),
            vec![cohort("camp-1", Some(15), Some("4"))],
        ))
        .await
        .unwrap();
    assert_eq!(moved.written, 1);
    assert_eq!(
        stored_cohort(&db, campaign).await.map(|row| (row.0, row.1)),
        Some((Some(15), Some("4".to_owned())))
    );
    assert_eq!(db.count("fact_cohort_daily").await, 1);
    db.drop_database().await;
}

#[tokio::test]
async fn a_batch_fetched_before_the_stored_one_is_skipped() {
    let Some(url) = database_url() else { return };
    let Seeded { db, campaign, .. } = seed(&url).await;
    let writer = PgMmpWriter::new(db.pool.clone());

    let newer = batch(
        message("cohort", "2026-12-10", "p2", "2026-12-15T01:30:00+07:00"),
        vec![cohort("camp-1", Some(15), Some("4"))],
    );
    writer.write_batch(&newer).await.unwrap();
    let older = writer
        .write_batch(&batch(
            message("cohort", "2026-12-10", "p1", "2026-12-14T23:30:00+07:00"),
            vec![cohort("camp-1", Some(12), Some("3.5"))],
        ))
        .await
        .unwrap();

    assert!(older.stale);
    assert_eq!(older.written, 0);
    assert_eq!(stored_cohort(&db, campaign).await.map(|row| row.0), Some(Some(15)));
    assert_eq!(
        watermark(&db, "cohort", "2026-12-10").await.and_then(|row| row.1),
        Some(newer.message.sha256.to_string())
    );
    db.drop_database().await;
}

#[tokio::test]
async fn rows_of_an_unknown_campaign_are_not_stored_but_the_day_is_still_synced() {
    let Some(url) = database_url() else { return };
    let Seeded { db, .. } = seed(&url).await;
    let writer = PgMmpWriter::new(db.pool.clone());

    let report = writer
        .write_batch(&batch(
            message("cohort", "2026-12-10", "p1", "2026-12-14T23:30:00+07:00"),
            vec![cohort("camp-1", Some(3), None), cohort("camp-unknown", Some(9), None)],
        ))
        .await
        .unwrap();

    assert_eq!((report.matched, report.unmatched, report.written), (1, 1, 1));
    assert_eq!(db.count("fact_cohort_daily").await, 1);
    assert_eq!(
        watermark(&db, "cohort", "2026-12-10").await.map(|row| row.0),
        Some("ok".to_owned())
    );
    db.drop_database().await;
}

async fn open_orphan_alerts(db: &TestDb) -> Vec<serde_json::Value> {
    sqlx::query_scalar(
        "SELECT ref FROM data_health_alerts WHERE kind = 'orphan_campaign' AND status = 'open' \
         ORDER BY ref ->> 'campaign_external_id'",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn installs_of_an_unknown_campaign_open_one_orphan_alert_that_a_rewrite_or_a_stale_batch_does_not_repeat() {
    let Some(url) = database_url() else { return };
    let Seeded { db, .. } = seed(&url).await;
    let writer = PgMmpWriter::new(db.pool.clone());
    let rows = || {
        vec![
            cohort("camp-1", Some(3), None),
            cohort("camp-unknown", Some(9), None),
            cohort("camp-idle", Some(0), None),
        ]
    };

    let first = writer
        .write_batch(&batch(
            message("cohort", "2026-12-10", "p2", "2026-12-15T01:30:00+07:00"),
            rows(),
        ))
        .await
        .unwrap();
    let again = writer
        .write_batch(&batch(
            message("cohort", "2026-12-10", "p3", "2026-12-15T02:30:00+07:00"),
            rows(),
        ))
        .await
        .unwrap();
    let stale = writer
        .write_batch(&batch(
            message("cohort", "2026-12-10", "p1", "2026-12-14T23:30:00+07:00"),
            vec![cohort("camp-late", Some(5), None)],
        ))
        .await
        .unwrap();

    assert_eq!((first.unmatched, first.orphan_alerts), (2, 1));
    assert_eq!(again.orphan_alerts, 0, "the alert of camp-unknown is already open");
    assert!(stale.stale);
    assert_eq!(stale.orphan_alerts, 0, "a skipped batch opens nothing");
    assert_eq!(
        open_orphan_alerts(&db).await,
        vec![serde_json::json!({
            "adjust_app_token": TOKEN,
            "campaign_external_id": "camp-unknown",
            "reason": "campaign_unknown",
        })],
        "a row of zero Installs has nothing to lose"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn active_revenue_and_skan_reach_their_own_tables_only() {
    let Some(url) = database_url() else { return };
    let Seeded { db, app, campaign } = seed(&url).await;
    let writer = PgMmpWriter::new(db.pool.clone());

    let revenue = FactRow::ActiveRevenue(ActiveRevenueFact {
        revenue_date: date("2026-12-11"),
        adjust_app_token: TOKEN.to_owned(),
        os: Some(Os::Android),
        campaign_external_id: "camp-1".to_owned(),
        ad_rev: dec("7.25"),
    });
    writer
        .write_batch(&batch(
            message("active_ad_revenue", "2026-12-11", "r1", "2026-12-14T23:30:00+07:00"),
            vec![revenue],
        ))
        .await
        .unwrap();

    let skan = FactRow::Skan(SkanFact {
        postback_date: date("2026-12-12"),
        adjust_app_token: TOKEN.to_owned(),
        os: Some(Os::Android),
        campaign_external_id: "camp-1".to_owned(),
        installs: 4,
        conversion_values: BTreeMap::from([("0".to_owned(), 1), ("12".to_owned(), 3)]),
        revenue_estimated: None,
        estimated: true,
    });
    writer
        .write_batch(&batch(
            message("skan", "2026-12-12", "s1", "2026-12-14T23:30:00+07:00"),
            vec![skan],
        ))
        .await
        .unwrap();

    let stored_revenue: (Uuid, Decimal) =
        sqlx::query_as("SELECT app_id, ad_rev FROM fact_active_ad_revenue WHERE campaign_id = $1")
            .bind(campaign)
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(stored_revenue, (app, dec("7.25")));
    let stored_skan: (i64, serde_json::Value, Option<Decimal>, bool) = sqlx::query_as(
        "SELECT installs, conversion_values, revenue_estimated, estimated FROM fact_skan_daily WHERE campaign_id = $1",
    )
    .bind(campaign)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(stored_skan, (4, serde_json::json!({"0": 1, "12": 3}), None, true));
    assert_eq!(
        db.count("fact_cohort_daily").await,
        0,
        "SKAN never becomes a Cohort row"
    );
    assert_eq!(
        watermark(&db, "active_ad_revenue", "2026-12-11").await.map(|row| row.0),
        Some("ok".to_owned())
    );
    assert_eq!(
        watermark(&db, "skan", "2026-12-12").await.map(|row| row.0),
        Some("ok".to_owned())
    );
    db.drop_database().await;
}

#[tokio::test]
async fn the_sink_accepts_an_adjust_batch() {
    let Some(url) = database_url() else { return };
    let Seeded { db, .. } = seed(&url).await;
    let writer = PgMmpWriter::new(db.pool.clone());

    let sink: &dyn BatchSink = &writer;
    sink.write(&batch(
        message("cohort", "2026-12-10", "p1", "2026-12-14T23:30:00+07:00"),
        vec![cohort("camp-1", Some(1), None)],
    ))
    .await
    .unwrap();

    assert_eq!(db.count("fact_cohort_daily").await, 1);
    db.drop_database().await;
}

#[tokio::test]
async fn a_cohort_country_batch_lands_by_country_replaces_its_countries_and_leaves_the_cohort_table_alone() {
    let Some(url) = database_url() else { return };
    let Seeded { db, campaign, .. } = seed(&url).await;
    let writer = PgMmpWriter::new(db.pool.clone());

    let first = batch(
        message("cohort_country", "2026-12-10", "c1", "2026-12-14T23:30:00+07:00"),
        vec![country_cohort("US", 7), country_cohort("ZZ", 2)],
    );
    let report = writer.write_batch(&first).await.unwrap();
    assert_eq!((report.matched, report.written, report.stale), (2, 2, false));
    assert_eq!(
        stored_countries(&db, campaign).await,
        vec![("US".to_owned(), Some(7)), ("ZZ".to_owned(), Some(2))]
    );
    assert_eq!(db.count("fact_cohort_daily").await, 0);
    assert_eq!(
        watermark(&db, "cohort_country", "2026-12-10").await,
        Some(("ok".to_owned(), Some(first.message.sha256.to_string())))
    );
    assert_eq!(watermark(&db, "cohort", "2026-12-10").await, None);

    let again = writer
        .write_batch(&batch(
            message("cohort_country", "2026-12-10", "c1", "2026-12-15T00:30:00+07:00"),
            vec![country_cohort("US", 7), country_cohort("ZZ", 2)],
        ))
        .await
        .unwrap();
    assert_eq!(again.written, 0, "an unchanged country is not updated");

    let regrouped = writer
        .write_batch(&batch(
            message("cohort_country", "2026-12-10", "c2", "2026-12-15T01:30:00+07:00"),
            vec![country_cohort("US", 9)],
        ))
        .await
        .unwrap();
    assert_eq!(regrouped.written, 2, "US updated, ZZ removed");
    assert_eq!(stored_countries(&db, campaign).await, vec![("US".to_owned(), Some(9))]);

    let late = writer
        .write_batch(&batch(
            message("cohort_country", "2026-12-10", "c0", "2026-12-14T20:00:00+07:00"),
            vec![country_cohort("VN", 1)],
        ))
        .await
        .unwrap();
    assert!(late.stale);
    assert_eq!(stored_countries(&db, campaign).await, vec![("US".to_owned(), Some(9))]);
    db.drop_database().await;
}
