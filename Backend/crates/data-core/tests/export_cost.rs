// Cost Export GET /api/export/cost against a real Postgres: authentication, the range limit, rows and totals, OS and
// currency handling, and the Pending Hours count.

mod export_support;
mod writer_support;

use std::sync::Arc;

use data_core::http::export::{self, NoCache};
use export_support::*;
use serde_json::{Value, json};
use sqlx::types::Uuid;
use writer_support::*;

const BASE: &str = "app_id=com.lutech.export&from=2026-12-01&to=2026-12-12";

fn daily(date: &str, platform: &str, spend: &str, fx_rate: &str, fx_provisional: bool) -> Value {
    json!({ "date": date, "platform": platform, "spend": spend, "fx_rate": fx_rate, "fx_provisional": fx_provisional })
}

fn rows(reply: &Reply) -> Vec<Value> {
    reply.body["rows"].as_array().unwrap().clone()
}

#[tokio::test]
async fn rejects_missing_unknown_revoked_expired_and_out_of_scope_keys() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let router = export::router(state(&seed.db, Arc::new(NoCache)));
    let revoked = add_key(&seed.db, true, &[], "revoked", false).await;
    let expired = add_key(&seed.db, true, &[], "active", true).await;
    let android_only = add_key(&seed.db, false, &[seed.android], "active", false).await;
    let other = add_key(&seed.db, false, &[Uuid::from_u128(0xdead_beef)], "active", false).await;

    for key in [
        None,
        Some("aik_test.unknown"),
        Some(revoked.as_str()),
        Some(expired.as_str()),
    ] {
        let reply = get(&router, BASE, key).await;
        assert_eq!(reply.status, 401, "{key:?}");
        assert_eq!(reply.body, json!({ "code": "UNAUTHENTICATED" }));
    }
    let denied = get(&router, BASE, Some(&other)).await;
    assert_eq!(denied.status, 403);
    assert_eq!(denied.body["code"], "PERMISSION_DENIED");
    let partial = get(&router, BASE, Some(&android_only)).await;
    assert_eq!(partial.status, 403, "os=all needs every OS of the app");
    let allowed = get(&router, &format!("{BASE}&os=android"), Some(&android_only)).await;
    assert_eq!(allowed.status, 200);
    let unknown = get(
        &router,
        "app_id=com.nope&from=2026-12-01&to=2026-12-02",
        Some(&seed.key),
    )
    .await;
    assert_eq!(
        (unknown.status, unknown.body["code"].as_str()),
        (404, Some("APP_NOT_FOUND"))
    );
    seed.db.drop_database().await;
}

#[tokio::test]
async fn records_when_a_key_was_last_used() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let router = export::router(state(&seed.db, Arc::new(NoCache)));
    assert_eq!(get(&router, BASE, Some(&seed.key)).await.status, 200);
    let mut used = false;
    for _ in 0..50 {
        let value: Option<chrono::DateTime<chrono::Utc>> =
            sqlx::query_scalar("SELECT last_used_at FROM api_keys LIMIT 1")
                .fetch_one(&seed.db.pool)
                .await
                .unwrap();
        used = used || value.is_some();
        if used {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(used);
    seed.db.drop_database().await;
}

#[tokio::test]
async fn enforces_the_range_and_validates_parameters() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let router = export::router(state(&seed.db, Arc::new(NoCache)));
    let key = Some(seed.key.as_str());

    let malformed = get(&router, "app_id=%FF%FE&from=2026-12-01&to=2026-12-12", key).await;
    assert_eq!(
        malformed.status, 404,
        "an undecodable value is read lossily and matches no App"
    );
    assert_eq!(malformed.body["code"], "APP_NOT_FOUND");
    let backwards = get(&router, "app_id=com.lutech.export&from=2026-12-12&to=2026-12-01", key).await;
    assert_eq!(
        (backwards.status, backwards.body["code"].as_str()),
        (400, Some("EXPORT_RANGE_INVALID"))
    );
    let long = get(&router, "app_id=com.lutech.export&from=2026-01-01&to=2026-04-03", key).await;
    assert_eq!(
        (long.status, long.body["code"].as_str()),
        (400, Some("EXPORT_RANGE_INVALID"))
    );
    let edge = get(&router, "app_id=com.lutech.export&from=2026-01-01&to=2026-04-02", key).await;
    assert_eq!(edge.status, 200, "92 days are allowed");

    for (query, field) in [
        ("from=2026-12-01&to=2026-12-02", "app_id"),
        ("app_id=com.lutech.export&to=2026-12-02", "from"),
        ("app_id=com.lutech.export&from=2026-12-01&to=2026-12-02&os=web", "os"),
        (
            "app_id=com.lutech.export&from=2026-12-01&to=2026-12-02&granularity=weekly",
            "granularity",
        ),
        (
            "app_id=com.lutech.export&from=2026-12-01&to=2026-12-02&currency=EUR",
            "currency",
        ),
    ] {
        let reply = get(&router, query, key).await;
        assert_eq!(reply.status, 400, "{query}");
        assert_eq!(
            reply.body,
            json!({ "code": "VALIDATION_FAILED", "params": { "field": field } })
        );
    }
    seed.db.drop_database().await;
}

#[tokio::test]
async fn daily_rows_skip_days_without_spend_and_os_all_is_android_plus_ios() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    spend(db, seed.android, "android", "2026-12-01", 3, "meta", "10.123456").await;
    spend(db, seed.android, "android", "2026-12-01", 4, "meta", "0.000050").await;
    spend(db, seed.ios, "ios", "2026-12-01", 3, "meta", "0.000050").await;
    mark_provisional(db, seed.ios, "2026-12-01").await;
    spend(db, seed.ios, "ios", "2026-12-03", 9, "google", "5").await;
    let router = export::router(state(db, Arc::new(NoCache)));
    let key = Some(seed.key.as_str());

    let all = get(&router, BASE, key).await;
    assert_eq!(all.status, 200);
    assert_eq!(all.body["timezone"], "Asia/Ho_Chi_Minh");
    assert_eq!(all.body["currency"], "USD");
    assert_eq!(all.body["granularity"], "daily");
    assert_eq!(all.body["os"], "all");
    assert_eq!(
        rows(&all),
        vec![
            daily("2026-12-01", "meta", "10.1236", "1.0000", true),
            daily("2026-12-03", "google", "5.0000", "1.0000", false),
        ],
        "2026-12-02 has no Spend and therefore no row"
    );
    assert_eq!(all.body["total"], "15.1236");
    assert_eq!(all.body["pending_hours"], 0);
    assert!(all.body["data_as_of"].as_str().unwrap().ends_with("+07:00"));

    let android = get(&router, &format!("{BASE}&os=android"), key).await;
    let ios = get(&router, &format!("{BASE}&os=ios"), key).await;
    let sum = |reply: &Reply| {
        reply.body["total"]
            .as_str()
            .unwrap()
            .parse::<rust_decimal::Decimal>()
            .unwrap()
    };
    assert_eq!(sum(&all), sum(&android) + sum(&ios));
    assert_eq!(android.body["total"], "10.1235");
    assert_eq!(ios.body["total"], "5.0001");
    seed.db.drop_database().await;
}

#[tokio::test]
async fn hourly_rows_keep_the_hour_and_order() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    spend(db, seed.android, "android", "2026-12-02", 13, "tiktok", "1.5").await;
    spend(db, seed.android, "android", "2026-12-02", 13, "meta", "2.25").await;
    spend(db, seed.android, "android", "2026-12-01", 23, "meta", "3").await;
    let router = export::router(state(db, Arc::new(NoCache)));
    let reply = get(&router, &format!("{BASE}&granularity=hourly"), Some(&seed.key)).await;
    let shown: Vec<(String, i64, String, String)> = rows(&reply)
        .iter()
        .map(|row| {
            (
                row["date"].as_str().unwrap().to_owned(),
                row["hour"].as_i64().unwrap(),
                row["platform"].as_str().unwrap().to_owned(),
                row["spend"].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    assert_eq!(
        shown,
        vec![
            ("2026-12-01".into(), 23, "meta".into(), "3.0000".into()),
            ("2026-12-02".into(), 13, "meta".into(), "2.2500".into()),
            ("2026-12-02".into(), 13, "tiktok".into(), "1.5000".into()),
        ]
    );
    assert_eq!(reply.body["total"], "6.7500");
    seed.db.drop_database().await;
}

#[tokio::test]
async fn vnd_converts_each_day_with_its_own_rate() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    spend(db, seed.android, "android", "2026-12-01", 0, "meta", "1").await;
    spend(db, seed.android, "android", "2026-12-02", 0, "meta", "1").await;
    spend(db, seed.android, "android", "2026-12-03", 0, "meta", "1").await;
    rate(db, "2026-11-30", "24000", "USD", "VND", false).await;
    rate(db, "2026-12-01", "25000", "USD", "VND", false).await;
    rate(db, "2026-12-01", "25100", "USD", "VND", true).await;
    rate(db, "2026-12-02", "26000", "VND", "USD", false).await;
    let router = export::router(state(db, Arc::new(NoCache)));
    let reply = get(&router, &format!("{BASE}&currency=VND"), Some(&seed.key)).await;
    assert_eq!(reply.status, 200);
    assert_eq!(
        rows(&reply),
        vec![
            daily("2026-12-01", "meta", "25100.0000", "25100.0000", false),
            daily("2026-12-02", "meta", "26000.0000", "26000.0000", false),
            daily("2026-12-03", "meta", "26000.0000", "26000.0000", true),
        ]
    );
    assert_eq!(reply.body["total"], "77100.0000");
    assert_eq!(reply.body["currency"], "VND");

    let early = get(
        &router,
        "app_id=com.lutech.export&from=2026-11-01&to=2026-11-02&currency=VND",
        Some(&seed.key),
    )
    .await;
    assert_eq!(early.status, 200, "no Spend means no conversion is needed");
    spend(db, seed.android, "android", "2026-11-01", 0, "meta", "1").await;
    let missing = get(
        &router,
        "app_id=com.lutech.export&from=2026-11-01&to=2026-11-02&currency=VND",
        Some(&seed.key),
    )
    .await;
    assert_eq!(
        (missing.status, missing.body["code"].as_str()),
        (503, Some("FX_RATE_UNAVAILABLE"))
    );
    seed.db.drop_database().await;
}

async fn watermark(
    db: &TestDb,
    account: &data_core::ingest::account::AccountContext,
    day: &str,
    hour: i16,
    status: &str,
) {
    sqlx::query(
        "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status) \
         VALUES ($1, $2, $3::date, $4, 'delivery', $5)",
    )
    .bind(&account.source)
    .bind(account.ad_account_id)
    .bind(day)
    .bind(hour)
    .bind(status)
    .execute(&db.pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn pending_hours_count_held_and_gap_hours_of_the_apps_accounts() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let meta = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let tiktok = db.seed_account("tiktok", "tt_1", "USD", "Asia/Ho_Chi_Minh").await;
    let stranger = db.seed_account("google", "g_1", "USD", "Asia/Ho_Chi_Minh").await;
    db.seed_campaign(&meta, "c1", Some(seed.android)).await;
    db.seed_campaign(&tiktok, "c2", Some(seed.ios)).await;
    let other_app = db.seed_app("com.other", "android").await;
    db.seed_campaign(&stranger, "c3", Some(other_app)).await;

    watermark(db, &meta, "2026-12-02", 5, "anomaly_hold").await;
    watermark(db, &meta, "2026-12-02", 6, "gap_retrying").await;
    watermark(db, &meta, "2026-12-02", 7, "ok").await;
    watermark(db, &meta, "2026-12-02", 8, "pending").await;
    watermark(db, &tiktok, "2026-12-02", 5, "gap_retrying").await;
    watermark(db, &tiktok, "2026-12-20", 1, "gap_retrying").await;
    watermark(db, &stranger, "2026-12-02", 9, "anomaly_hold").await;
    let router = export::router(state(db, Arc::new(NoCache)));
    let key = Some(seed.key.as_str());

    let all = get(&router, BASE, key).await;
    assert_eq!(
        all.body["pending_hours"], 2,
        "hour 5 is held on two accounts and counts once; hour 6 is a Gap"
    );
    let android = get(&router, &format!("{BASE}&os=android"), key).await;
    assert_eq!(android.body["pending_hours"], 2);
    let ios = get(&router, &format!("{BASE}&os=ios"), key).await;
    assert_eq!(ios.body["pending_hours"], 1);
    let later = get(&router, "app_id=com.lutech.export&from=2026-12-15&to=2026-12-25", key).await;
    assert_eq!(later.body["pending_hours"], 1);
    seed.db.drop_database().await;
}
