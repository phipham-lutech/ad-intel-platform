// The by-country delivery writer against a real Postgres: one Ad Account day lands per country, the same payload
// again writes nothing, a later payload replaces the countries of that day, and a payload fetched before the stored
// one is skipped. The hourly fact table is never touched.

mod writer_support;

use contracts::ingest_raw_v1::IngestRaw;
use data_core::ingest::account::AccountContext;
use data_core::ingest::rows::{CountryDeliveryFact, FactRow, NormalizedBatch};
use data_core::ingest::testing::message_for_payload;
use data_core::writer::PgCountryWriter;
use rust_decimal::Decimal;
use writer_support::*;

const DAY: &str = "2026-12-12";

fn row(ad: &str, country: &str, spend: &str) -> FactRow {
    let mut delivery = fact(ad, DAY, 0, spend);
    delivery.impressions = 500;
    FactRow::CountryDelivery(CountryDeliveryFact {
        country_code: country.to_owned(),
        account_calendar_day: false,
        delivery,
    })
}

fn country_batch(account: &AccountContext, tag: &str, fetched_at: &str, rows: Vec<FactRow>) -> NormalizedBatch {
    let message = message_for_payload(
        &account.source,
        &account.external_id,
        "delivery_country",
        DAY,
        false,
        tag.as_bytes(),
    );
    let mut value = serde_json::to_value(&message).unwrap();
    value["fetched_at"] = serde_json::json!(fetched_at);
    let message: IngestRaw = serde_json::from_value(value).unwrap();
    NormalizedBatch {
        message,
        account: account.clone(),
        rows,
        warnings: Vec::new(),
        fx_provisional: false,
    }
}

async fn stored(db: &TestDb) -> Vec<(String, String, Decimal, i64, bool)> {
    sqlx::query_as(
        "SELECT a.external_id, f.country_code, f.spend_usd, f.impressions, f.account_calendar_day \
         FROM fact_delivery_country_daily f JOIN ads a ON a.id = f.ad_id \
         WHERE f.reporting_date = $1::date ORDER BY a.external_id, f.country_code",
    )
    .bind(DAY)
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

async fn watermark(db: &TestDb, account: &AccountContext) -> Option<(String, Option<String>)> {
    sqlx::query_as(
        "SELECT status, payload_sha256 FROM ingestion_watermarks WHERE source = $1 AND ad_account_id = $2 \
         AND reporting_date = $3::date AND reporting_hour = 0 AND kind = 'delivery_country'",
    )
    .bind(&account.source)
    .bind(account.ad_account_id)
    .bind(DAY)
    .fetch_optional(&db.pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_day_by_country_lands_once_and_a_later_payload_replaces_its_countries() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    db.seed_campaign(&account, "camp-1", None).await;
    let writer = PgCountryWriter::new(db.pool.clone());

    let rows = || {
        vec![
            row("ad-1", "US", "12.5"),
            row("ad-1", "ZZ", "0.5"),
            row("ad-2", "VN", "3"),
        ]
    };
    let first = country_batch(&account, "p1", "2026-12-13T08:00:00+07:00", rows());
    let report = writer.write_batch(&first).await.unwrap();
    assert_eq!(
        (report.rows, report.written, report.removed, report.stale),
        (3, 3, 0, false)
    );
    assert_eq!(
        stored(&db).await,
        vec![
            ("ad-1".to_owned(), "US".to_owned(), dec("12.5"), 500, false),
            ("ad-1".to_owned(), "ZZ".to_owned(), dec("0.5"), 500, false),
            ("ad-2".to_owned(), "VN".to_owned(), dec("3"), 500, false),
        ]
    );
    assert_eq!(
        watermark(&db, &account).await,
        Some(("ok".to_owned(), Some(first.message.sha256.to_string())))
    );
    assert_eq!(db.count("fact_delivery_hourly").await, 0);
    assert_eq!(db.watermark_status(&account, DAY, 0).await, None);

    let again = writer
        .write_batch(&country_batch(&account, "p1", "2026-12-13T09:00:00+07:00", rows()))
        .await
        .unwrap();
    assert_eq!((again.written, again.removed), (0, 0), "the same figures write nothing");

    let later = writer
        .write_batch(&country_batch(
            &account,
            "p2",
            "2026-12-13T10:00:00+07:00",
            vec![row("ad-1", "US", "14"), row("ad-2", "VN", "3")],
        ))
        .await
        .unwrap();
    assert_eq!((later.written, later.removed), (1, 1));
    assert_eq!(
        stored(&db).await,
        vec![
            ("ad-1".to_owned(), "US".to_owned(), dec("14"), 500, false),
            ("ad-2".to_owned(), "VN".to_owned(), dec("3"), 500, false),
        ]
    );

    let early = writer
        .write_batch(&country_batch(
            &account,
            "p0",
            "2026-12-13T07:00:00+07:00",
            vec![row("ad-1", "GB", "99")],
        ))
        .await
        .unwrap();
    assert!(early.stale);
    assert_eq!(stored(&db).await.len(), 2);
    db.drop_database().await;
}

#[tokio::test]
async fn an_empty_payload_keeps_what_the_store_held_and_still_marks_the_day_ok() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    db.seed_campaign(&account, "camp-1", None).await;
    let writer = PgCountryWriter::new(db.pool.clone());

    writer
        .write_batch(&country_batch(
            &account,
            "p1",
            "2026-12-13T08:00:00+07:00",
            vec![row("ad-1", "US", "1")],
        ))
        .await
        .unwrap();
    let empty = country_batch(&account, "p2", "2026-12-13T09:00:00+07:00", Vec::new());
    let report = writer.write_batch(&empty).await.unwrap();

    assert_eq!((report.removed, report.stale), (0, false));
    assert_eq!(stored(&db).await.len(), 1);
    assert_eq!(
        watermark(&db, &account).await,
        Some(("ok".to_owned(), Some(empty.message.sha256.to_string())))
    );
    db.drop_database().await;
}
