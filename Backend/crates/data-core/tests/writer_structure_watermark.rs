// The end of the structure chain against a real Postgres: once the structure of an Ad Account is stored, the watermark
// the puller opened for that day turns ok, and an older payload never overwrites a newer one.

mod writer_support;

use contracts::ingest_raw_v1::IngestRaw;
use data_core::ingest::account::AccountContext;
use data_core::ingest::rows::NormalizedBatch;
use data_core::ingest::sink::BatchSink;
use data_core::ingest::testing::message_for_payload;
use data_core::writer::PgStructureWatermark;
use writer_support::*;

fn batch(account: &AccountContext, payload: &str, fetched_at: &str) -> NormalizedBatch {
    let message = message_for_payload(
        "meta",
        &account.external_id,
        "structure",
        "2026-12-14",
        false,
        payload.as_bytes(),
    );
    let mut value = serde_json::to_value(&message).unwrap();
    value["fetched_at"] = serde_json::json!(fetched_at);
    let message: IngestRaw = serde_json::from_value(value).unwrap();
    NormalizedBatch {
        message,
        account: account.clone(),
        rows: Vec::new(),
        warnings: Vec::new(),
        fx_provisional: false,
    }
}

async fn structure_watermark(db: &TestDb) -> Option<(String, Option<String>)> {
    sqlx::query_as(
        "SELECT status, payload_sha256 FROM ingestion_watermarks \
         WHERE kind = 'structure' AND reporting_date = '2026-12-14' AND reporting_hour = 0",
    )
    .fetch_optional(&db.pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_stored_structure_turns_the_pending_watermark_of_its_day_ok() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    sqlx::query(
        "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status) \
         VALUES ('meta', $1, '2026-12-14', 0, 'structure', 'pending')",
    )
    .bind(account.ad_account_id)
    .execute(&db.pool)
    .await
    .unwrap();
    let sink = PgStructureWatermark::new(db.pool.clone());

    let first = batch(&account, "s1", "2026-12-14T10:00:00+07:00");
    sink.write(&first).await.unwrap();

    assert_eq!(
        structure_watermark(&db).await,
        Some(("ok".to_owned(), Some(first.message.sha256.to_string())))
    );
    db.drop_database().await;
}

#[tokio::test]
async fn an_older_structure_payload_leaves_the_newer_watermark_alone() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let sink = PgStructureWatermark::new(db.pool.clone());

    let newer = batch(&account, "s2", "2026-12-14T11:00:00+07:00");
    sink.write(&newer).await.unwrap();
    sink.write(&batch(&account, "s1", "2026-12-14T10:00:00+07:00"))
        .await
        .unwrap();

    assert_eq!(
        structure_watermark(&db).await.and_then(|row| row.1),
        Some(newer.message.sha256.to_string())
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_stored_structure_also_closes_the_older_pending_days_it_supersedes() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let other = db.seed_account("meta", "act_2", "USD", "Asia/Ho_Chi_Minh").await;
    for (id, day) in [
        (account.ad_account_id, "2026-12-12"),
        (account.ad_account_id, "2026-12-15"),
        (other.ad_account_id, "2026-12-12"),
    ] {
        sqlx::query(
            "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status) \
             VALUES ('meta', $1, $2::date, 0, 'structure', 'pending')",
        )
        .bind(id)
        .bind(day)
        .execute(&db.pool)
        .await
        .unwrap();
    }
    let sink = PgStructureWatermark::new(db.pool.clone());

    sink.write(&batch(&account, "s1", "2026-12-14T10:00:00+07:00"))
        .await
        .unwrap();

    let statuses: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT a.external_id, w.reporting_date::text, w.status FROM ingestion_watermarks w \
         JOIN ad_accounts a ON a.id = w.ad_account_id WHERE w.kind = 'structure' ORDER BY 1, 2",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    let row = |account: &str, day: &str, status: &str| (account.to_owned(), day.to_owned(), status.to_owned());
    assert_eq!(
        statuses,
        vec![
            row("act_1", "2026-12-12", "ok"),
            row("act_1", "2026-12-14", "ok"),
            row("act_1", "2026-12-15", "pending"),
            row("act_2", "2026-12-12", "pending"),
        ]
    );
    db.drop_database().await;
}
