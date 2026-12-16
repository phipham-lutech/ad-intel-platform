#![allow(dead_code)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use axum::http::Request;
use data_core::http::export::{self, ExportCache, ExportState, hash_api_key};
use http_body_util::BodyExt;
use serde_json::Value;
use sqlx::types::Uuid;
use tower::ServiceExt;

use super::writer_support::*;

pub const PATH: &str = "/api/export/cost";

pub struct Seed {
    pub db: TestDb,
    pub android: Uuid,
    pub ios: Uuid,
    pub key: String,
}

pub struct Reply {
    pub status: u16,
    pub body: Value,
    pub cache: Option<String>,
}

pub async fn seed(url: &str) -> Seed {
    let db = TestDb::create(url, 4).await;
    let store_id = "com.lutech.export";
    let android = db.seed_app(store_id, "android").await;
    let ios = db.seed_app(store_id, "ios").await;
    let key = add_key(&db, true, &[], "active", false).await;
    Seed { db, android, ios, key }
}

pub async fn add_key(db: &TestDb, all_apps: bool, app_ids: &[Uuid], status: &str, expired: bool) -> String {
    let plain = format!("aik_test.{}", unique("secret"));
    let expires = if expired { "now() - interval '1 hour'" } else { "NULL" };
    let revoked = if status == "revoked" { "now()" } else { "NULL" };
    sqlx::query(&format!(
        "INSERT INTO api_keys (name, key_prefix, key_hash, all_apps, app_ids, status, expires_at, revoked_at) \
         VALUES ('Finance', 'aik_test', $1, $2, $3, $4, {expires}, {revoked})"
    ))
    .bind(hash_api_key(&plain))
    .bind(all_apps)
    .bind(app_ids)
    .bind(status)
    .execute(&db.pool)
    .await
    .unwrap();
    plain
}

pub fn state(db: &TestDb, cache: Arc<dyn ExportCache>) -> ExportState {
    ExportState::new(db.pool.clone(), cache)
}

pub async fn spend(db: &TestDb, app: Uuid, os: &str, day: &str, hour: i16, platform: &str, usd: &str) {
    sqlx::query(
        "INSERT INTO agg_app_hourly_spend (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd) \
         VALUES ($1::date, $2, $3, $4, $5, $6::numeric) \
         ON CONFLICT (reporting_date, reporting_hour, app_id, os, platform_code) \
         DO UPDATE SET spend_usd = EXCLUDED.spend_usd, updated_at = now()",
    )
    .bind(day)
    .bind(hour)
    .bind(app)
    .bind(os)
    .bind(platform)
    .bind(usd)
    .execute(&db.pool)
    .await
    .unwrap();
}

pub async fn mark_provisional(db: &TestDb, app: Uuid, day: &str) {
    sqlx::query(
        "UPDATE agg_app_hourly_spend SET fx_provisional = true WHERE app_id = $1 AND reporting_date = $2::date",
    )
    .bind(app)
    .bind(day)
    .execute(&db.pool)
    .await
    .unwrap();
}

pub async fn rate(db: &TestDb, day: &str, value: &str, source: &str, target: &str, is_override: bool) {
    sqlx::query(
        "INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider, is_override) \
         VALUES ($1::date, $2, $3, $4::numeric, 'test', $5)",
    )
    .bind(day)
    .bind(source)
    .bind(target)
    .bind(value)
    .bind(is_override)
    .execute(&db.pool)
    .await
    .unwrap();
}

pub async fn get(router: &Router, query: &str, key: Option<&str>) -> Reply {
    let mut request = Request::get(format!("{PATH}?{query}"));
    if let Some(key) = key {
        request = request.header(export::API_KEY_HEADER, key);
    }
    let response = router
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status().as_u16();
    let cache = response
        .headers()
        .get(export::CACHE_HEADER)
        .map(|value| value.to_str().unwrap().to_owned());
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    Reply {
        status,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        cache,
    }
}
