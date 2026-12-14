#![allow(dead_code)]

// Shared setup of the writer integration tests. Every test gets its own database, built from the real migrations, so the
// pg_stat counters and the tables it reads are its own. Tests need DATABASE_URL (a role that may CREATE DATABASE) and are
// skipped, with a note on stderr, when it is missing; set REQUIRE_INTEGRATION=1 to turn that into a failure.

use std::path::Path;
use std::str::FromStr;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use chrono::{DateTime, NaiveDate, Utc};
use contracts::ingest_raw_v1::IngestRaw;
use data_core::ingest::account::AccountContext;
use data_core::ingest::rows::{DeliveryFact, FactRow, NormalizedBatch, Os};
use data_core::ingest::testing::message_for_payload;
use data_core::ingest::time::parse_timezone;
use data_core::writer::PgWriter;
use rust_decimal::Decimal;
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::types::Uuid;

pub fn database_url() -> Option<String> {
    let url = std::env::var("DATABASE_URL").ok().filter(|value| !value.is_empty());
    if url.is_none() {
        assert!(
            std::env::var("REQUIRE_INTEGRATION").as_deref() != Ok("1"),
            "integration environment missing: DATABASE_URL"
        );
        eprintln!("skipped: needs DATABASE_URL");
    }
    url
}

pub fn redis_url() -> Option<String> {
    let url = std::env::var("REDIS_URL").ok().filter(|value| !value.is_empty());
    if url.is_none() {
        assert!(
            std::env::var("REQUIRE_INTEGRATION").as_deref() != Ok("1"),
            "integration environment missing: REDIS_URL"
        );
        eprintln!("skipped: needs REDIS_URL");
    }
    url
}

pub fn unique(prefix: &str) -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    format!(
        "{prefix}_{nanos}_{}_{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    )
}

pub fn dec(text: &str) -> Decimal {
    text.parse().unwrap()
}

pub fn date(text: &str) -> NaiveDate {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

pub fn at(text: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(text).unwrap().with_timezone(&Utc)
}

fn migration_up(sql: &str) -> &str {
    let up = sql.split_once("-- migrate:up").expect("up marker").1;
    up.split_once("-- migrate:down").map_or(up, |parts| parts.0)
}

pub struct TestDb {
    pub pool: PgPool,
    admin: PgPool,
    name: String,
}

impl TestDb {
    // `connections` is the size of the pool the writer under test gets. A pool of one proves the writer never needs a
    // second connection while it holds its transaction, and lets a test flush the pg_stat counters of that one backend.
    pub async fn create(url: &str, connections: u32) -> Self {
        let name = unique("it_core004");
        let options = PgConnectOptions::from_str(url).unwrap();
        let admin = PgPoolOptions::new()
            .max_connections(1)
            .connect_with(options.clone())
            .await
            .unwrap();
        sqlx::query(&format!("CREATE DATABASE {name}"))
            .execute(&admin)
            .await
            .unwrap();
        let pool = PgPoolOptions::new()
            .max_connections(connections)
            .acquire_timeout(std::time::Duration::from_secs(20))
            .connect_with(options.database(&name))
            .await
            .unwrap();
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../db/migrations");
        let mut files: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| path.extension().is_some_and(|extension| extension == "sql"))
            .collect();
        files.sort();
        for file in files {
            let sql = std::fs::read_to_string(&file).unwrap();
            sqlx::raw_sql(migration_up(&sql))
                .execute(&pool)
                .await
                .unwrap_or_else(|err| panic!("{}: {err}", file.display()));
        }
        Self { pool, admin, name }
    }

    pub async fn drop_database(self) {
        self.pool.close().await;
        sqlx::query(&format!("DROP DATABASE {} WITH (FORCE)", self.name))
            .execute(&self.admin)
            .await
            .unwrap();
    }

    pub async fn seed_account(
        &self,
        platform: &str,
        external_id: &str,
        currency: &str,
        timezone: &str,
    ) -> AccountContext {
        let id: Uuid = sqlx::query_scalar(
            "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone) \
             VALUES ($1, $2, 'Test account', $3, $4) RETURNING id",
        )
        .bind(platform)
        .bind(external_id)
        .bind(currency)
        .bind(timezone)
        .fetch_one(&self.pool)
        .await
        .unwrap();
        AccountContext {
            source: platform.to_owned(),
            external_id: external_id.to_owned(),
            ad_account_id: Some(id),
            currency: Some(currency.to_owned()),
            timezone: parse_timezone(timezone).unwrap(),
        }
    }

    pub async fn seed_app(&self, bundle_id: &str, os: &str) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO apps (bundle_id, os, name, monetization) VALUES ($1, $2, 'Test app', 'iaa') RETURNING id",
        )
        .bind(bundle_id)
        .bind(os)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    pub async fn seed_campaign(&self, account: &AccountContext, external_id: &str, app_id: Option<Uuid>) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, name, status) \
             VALUES ($1, $2, $3, $4, 'Test campaign', 'ACTIVE') RETURNING id",
        )
        .bind(&account.source)
        .bind(account.ad_account_id)
        .bind(external_id)
        .bind(app_id)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    pub async fn count(&self, table: &str) -> i64 {
        sqlx::query_scalar(&format!("SELECT count(*) FROM {table}"))
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }

    pub async fn spend_of(&self, day: &str, hour: i16, ad_external_id: &str) -> Option<Decimal> {
        sqlx::query_scalar(
            "SELECT f.spend_usd FROM fact_delivery_hourly f JOIN ads a ON a.id = f.ad_id \
             WHERE f.reporting_date = $1::date AND f.reporting_hour = $2 AND a.external_id = $3",
        )
        .bind(day)
        .bind(hour)
        .bind(ad_external_id)
        .fetch_optional(&self.pool)
        .await
        .unwrap()
    }

    pub async fn watermark_status(&self, account: &AccountContext, day: &str, hour: i16) -> Option<String> {
        sqlx::query_scalar(
            "SELECT status FROM ingestion_watermarks WHERE source = $1 AND ad_account_id = $2 \
             AND reporting_date = $3::date AND reporting_hour = $4 AND kind = 'delivery'",
        )
        .bind(&account.source)
        .bind(account.ad_account_id)
        .bind(day)
        .bind(hour)
        .fetch_optional(&self.pool)
        .await
        .unwrap()
    }

    // Inserts and updates the fact partitions have seen. Flushes the pending counters of this pool's backend first, so
    // it is exact only when the pool holds a single connection and the writer under test shares it.
    pub async fn fact_tuple_counters(&self) -> (i64, i64) {
        sqlx::query("SELECT pg_stat_force_next_flush()")
            .execute(&self.pool)
            .await
            .unwrap();
        sqlx::query_as(
            "SELECT coalesce(sum(n_tup_ins), 0)::bigint, coalesce(sum(n_tup_upd), 0)::bigint \
             FROM pg_stat_user_tables WHERE relname LIKE 'fact_delivery_hourly_p%'",
        )
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }
}

pub fn writer_at(db: &TestDb, now: &str) -> PgWriter {
    let now = at(now);
    PgWriter::new(db.pool.clone()).with_clock(Arc::new(move || now))
}

pub struct FactSpec<'a> {
    pub ad: &'a str,
    pub campaign: &'a str,
    pub day: &'a str,
    pub hour: u8,
    pub spend: &'a str,
}

impl<'a> FactSpec<'a> {
    pub fn new(ad: &'a str, day: &'a str, hour: u8, spend: &'a str) -> Self {
        Self {
            ad,
            campaign: "camp-1",
            day,
            hour,
            spend,
        }
    }

    pub fn build(&self) -> DeliveryFact {
        DeliveryFact {
            platform_code: "meta".to_owned(),
            ad_external_id: self.ad.to_owned(),
            campaign_external_id: self.campaign.to_owned(),
            reporting_date: date(self.day),
            reporting_hour: self.hour,
            hourly_unavailable: false,
            os: Some(Os::Android),
            spend_original: dec(self.spend),
            original_currency: "USD".to_owned(),
            fx_rate_applied: Decimal::ONE,
            fx_provisional: false,
            spend_usd: dec(self.spend),
            impressions: 1000,
            link_clicks: 100,
            all_clicks: 130,
            click_through_installs: Some(8),
            view_through_installs: Some(2),
            hook_views: Some(300),
            video_plays: Some(900),
        }
    }
}

pub fn fact(ad: &str, day: &str, hour: u8, spend: &str) -> DeliveryFact {
    FactSpec::new(ad, day, hour, spend).build()
}

// A contract-valid delivery batch. `tag` makes the payload digest, and so the r2_key, unique to the batch.
pub fn batch(account: &AccountContext, tag: &str, fetched_at: &str, rows: Vec<DeliveryFact>) -> NormalizedBatch {
    let reporting_date = rows
        .first()
        .map_or_else(|| "2026-12-12".to_owned(), |row| row.reporting_date.to_string());
    let message = message_for_payload(
        &account.source,
        &account.external_id,
        "delivery",
        &reporting_date,
        false,
        tag.as_bytes(),
    );
    let mut value = serde_json::to_value(&message).unwrap();
    value["fetched_at"] = serde_json::json!(fetched_at);
    let message: IngestRaw = serde_json::from_value(value).unwrap();
    NormalizedBatch {
        message,
        account: account.clone(),
        rows: rows.into_iter().map(FactRow::Delivery).collect(),
        warnings: Vec::new(),
        fx_provisional: false,
    }
}

pub fn with_hours(mut batch: NormalizedBatch, reporting_date: &str, hours: &[u8]) -> NormalizedBatch {
    let mut value = serde_json::to_value(&batch.message).unwrap();
    value["reporting_date"] = serde_json::json!(reporting_date);
    value["hours"] = serde_json::json!(hours);
    value["r2_key"] = serde_json::json!(format!(
        "raw/{}/{}/{}_{}.json.zst",
        batch.message.source, reporting_date, batch.message.account_id, batch.message.sha256
    ));
    batch.message = serde_json::from_value(value).unwrap();
    batch
}

// Seeds `days` earlier days of one Reporting Hour at `spend` through the writer, so each gets rows and an ok watermark.
pub async fn seed_history(
    writer: &PgWriter,
    account: &AccountContext,
    first_day: &str,
    days: i64,
    hour: u8,
    spend: &str,
) {
    for offset in 0..days {
        let day = (date(first_day) + chrono::Duration::days(offset)).to_string();
        let seeded = batch(
            account,
            &format!("history-{day}"),
            "2026-12-14T00:10:00+07:00",
            vec![fact("ad-1", &day, hour, spend)],
        );
        writer.write_batch(&seeded, None).await.unwrap();
    }
}
