#![allow(dead_code)]

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use axum::Router;
use axum::body::Body;
use axum::http::Request;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use data_core::http::export::{self, EnvConsumer, ExportState, SecretKey, hash_api_key};
use hmac::{Hmac, Mac};
use http_body_util::BodyExt;
use serde_json::Value;
use sha2::Sha256;
use sqlx::types::Uuid;
use tower::ServiceExt;

use super::writer_support::*;

pub const PATH: &str = "/api/export/cost";
pub const DAILY_PATH: &str = "/api/export/cost/daily";
pub const STORE: &str = "com.lutech.export";
pub const OTHER_STORE: &str = "com.lutech.other";
pub const API_KEY: &str = "ck_test_consumer_key";
pub const SECRET: &[u8] = b"consumer-signing-secret";
pub const ALLOWED_IP: &str = "203.0.113.10";
pub const KEY_BYTES: [u8; 32] = [5; 32];

pub struct Seed {
    pub db: TestDb,
    pub app: Uuid,
    pub other_app: Uuid,
    pub meta_a: Uuid,
    pub meta_b: Uuid,
    pub tiktok_a: Uuid,
    pub unmapped: Uuid,
    pub other: Uuid,
}

pub struct Reply {
    pub status: u16,
    pub body: Value,
}

// One Android app with three mapped campaigns (two Meta in USD, one TikTok in VND), an unmapped Meta campaign, and a
// campaign of another store. One consumer may read STORE only.
pub async fn seed(url: &str) -> Seed {
    let db = TestDb::create(url, 4).await;
    let app = db.seed_app(STORE, "android").await;
    let other_app = db.seed_app(OTHER_STORE, "android").await;
    let meta = db.seed_account("meta", "act-1", "USD", "Asia/Ho_Chi_Minh").await;
    let tiktok = db.seed_account("tiktok", "tt-1", "VND", "Asia/Ho_Chi_Minh").await;
    let meta_a = db.seed_campaign(&meta, "c-meta-a", Some(app)).await;
    let meta_b = db.seed_campaign(&meta, "c-meta-b", Some(app)).await;
    let tiktok_a = db.seed_campaign(&tiktok, "c-tt-a", Some(app)).await;
    let unmapped = db.seed_campaign(&meta, "c-unmapped", None).await;
    let other = db.seed_campaign(&meta, "c-other", Some(other_app)).await;
    insert_consumer(&db, "finance", API_KEY, SECRET, &["203.0.113.0/24"], &[STORE], "active").await;
    Seed {
        db,
        app,
        other_app,
        meta_a,
        meta_b,
        tiktok_a,
        unmapped,
        other,
    }
}

fn seal(secret: &[u8]) -> String {
    let cipher = Aes256Gcm::new_from_slice(&KEY_BYTES).unwrap();
    let nonce = [1u8; 12];
    let sealed = cipher.encrypt(Nonce::from_slice(&nonce), secret).unwrap();
    let mut bytes = nonce.to_vec();
    bytes.extend(sealed);
    STANDARD.encode(bytes)
}

pub async fn insert_consumer(
    db: &TestDb,
    name: &str,
    key: &str,
    secret: &[u8],
    allowlist: &[&str],
    stores: &[&str],
    status: &str,
) {
    let allowlist: Vec<String> = allowlist.iter().map(|value| (*value).to_owned()).collect();
    let stores: Vec<String> = stores.iter().map(|value| (*value).to_owned()).collect();
    sqlx::query(
        "INSERT INTO cost_consumers \
         (name, key_prefix, key_hash, signing_secret_ciphertext, ip_allowlist, store_ids, status, revoked_at) \
         VALUES ($1, 'ck_test', $2, $3, $4::text[]::cidr[], $5, $6, CASE WHEN $6 = 'revoked' THEN now() END)",
    )
    .bind(name)
    .bind(hash_api_key(key))
    .bind(seal(secret))
    .bind(allowlist)
    .bind(stores)
    .bind(status)
    .execute(&db.pool)
    .await
    .unwrap();
}

// One hourly delivery row. `app` is None for an unmapped campaign.
pub struct Fact<'a> {
    pub campaign: Uuid,
    pub app: Option<Uuid>,
    pub platform: &'a str,
    pub day: &'a str,
    pub hour: i16,
    pub spend: &'a str,
    pub currency: &'a str,
}

// One ad per fact keeps (reporting_date, reporting_hour, ad_id) unique.
pub async fn insert_fact(db: &TestDb, fact: Fact<'_>) {
    let Fact {
        campaign,
        app,
        platform,
        day,
        hour,
        spend,
        currency,
    } = fact;
    let ad: Uuid = sqlx::query_scalar(
        "INSERT INTO ads (campaign_id, external_id, name, status) VALUES ($1, $2, 'ad', 'active') RETURNING id",
    )
    .bind(campaign)
    .bind(unique("ad"))
    .fetch_one(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO fact_delivery_hourly \
         (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, platform_code, spend_original, \
          original_currency, fx_rate_applied, spend_usd) \
         VALUES ($1::date, $2, $3, $4, $5, 'android', $6, $7::numeric, $8, 1, $7::numeric)",
    )
    .bind(day)
    .bind(hour)
    .bind(ad)
    .bind(campaign)
    .bind(app)
    .bind(platform)
    .bind(spend)
    .bind(currency)
    .execute(&db.pool)
    .await
    .unwrap();
}

pub fn router(db: &TestDb) -> Router {
    let key = SecretKey::from_base64(&STANDARD.encode(KEY_BYTES)).unwrap();
    export::router(ExportState::new(db.pool.clone(), Some(key), None))
}

pub const ENV_API_KEY: &str = "ck_env_consumer_key_0123456789abcdef";
pub const ENV_SECRET: &str = "env-consumer-signing-secret-0123456789";
pub const ENV_IP: &str = "198.51.100.7";

// Only the consumer of the environment, as on a server without EXPORT_SECRET_KEY.
pub fn env_router(db: &TestDb) -> Router {
    let consumer = EnvConsumer::new(ENV_API_KEY, ENV_SECRET, ENV_IP).unwrap();
    export::router(ExportState::new(db.pool.clone(), None, Some(consumer)))
}

pub fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

// Sorts query segments the same way the server does, so the canonical string matches.
pub fn sorted(query: &str) -> String {
    let mut segments: Vec<&str> = query.split('&').filter(|segment| !segment.is_empty()).collect();
    segments.sort_unstable();
    segments.join("&")
}

// `sign_query` is what the signature covers and `sent_query` is what the request carries; they differ only in the
// tamper test.
pub fn get_with(
    sign_query: &str,
    sent_query: &str,
    key: &str,
    secret: &[u8],
    timestamp: i64,
    ip: &str,
) -> Request<Body> {
    signed(PATH, sign_query, sent_query, key, secret, timestamp, ip)
}

// A correctly signed call of the daily route by the seeded consumer.
pub fn get_daily(query: &str) -> Request<Body> {
    signed(DAILY_PATH, query, query, API_KEY, SECRET, now(), ALLOWED_IP)
}

pub fn signed(
    path: &str,
    sign_query: &str,
    sent_query: &str,
    key: &str,
    secret: &[u8],
    timestamp: i64,
    ip: &str,
) -> Request<Body> {
    let canonical = format!("GET\n{path}\n{}\n{timestamp}", sorted(sign_query));
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret).unwrap();
    mac.update(canonical.as_bytes());
    let signature: String = mac
        .finalize()
        .into_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Request::builder()
        .method("GET")
        .uri(format!("{path}?{sent_query}"))
        .header("x-api-key", key)
        .header("x-timestamp", timestamp.to_string())
        .header("x-signature", signature)
        .header("x-forwarded-for", ip)
        .body(Body::empty())
        .unwrap()
}

pub fn get(query: &str, key: &str, secret: &[u8], timestamp: i64, ip: &str) -> Request<Body> {
    get_with(query, query, key, secret, timestamp, ip)
}

pub async fn send(router: &Router, request: Request<Body>) -> Reply {
    let response = router.clone().oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Reply { status, body }
}

pub fn code(reply: &Reply) -> &str {
    reply.body["code"].as_str().unwrap_or("")
}

// The call log is written off the request path, so tests wait for the expected number of rows.
pub async fn wait_for_log(db: &TestDb, expected: i64) {
    for _ in 0..50 {
        if db.count("export_call_log").await >= expected {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("export_call_log did not reach {expected} rows");
}
