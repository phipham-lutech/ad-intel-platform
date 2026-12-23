// Integration tests against real Redis, Postgres and an S3-compatible store (the real R2 bucket from Backend/.env). Each test needs its own
// environment variables and is skipped, with a note on stderr, when they are missing; set REQUIRE_INTEGRATION=1 to
// turn a missing variable into a failure. Every test creates uniquely named streams, schemas and buckets and removes
// them.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use aws_sdk_s3::config::{
    BehaviorVersion, Credentials, Region, RequestChecksumCalculation, ResponseChecksumValidation,
};
use aws_sdk_s3::primitives::ByteStream;
use contracts::events_v1::Event;
use contracts::ingest_raw_v1::IngestRawKind;
use data_core::ingest::bus::{DeadLetter, StreamBus};
use data_core::ingest::config::{IngestConfig, R2Config};
use data_core::ingest::events::{EventPublisher, RedisEventPublisher, platform_mapping_changed};
use data_core::ingest::fx::{self, FxRates, PgFxRates};
use data_core::ingest::normalizer::NormalizerRegistry;
use data_core::ingest::rows::{FactRow, NormalizedBatch};
use data_core::ingest::sink::{BatchSink, SinkError};
use data_core::ingest::store::{ObjectStoreError, R2ObjectStore, RawObjectStore};
use data_core::ingest::testing::{compress, message_for_payload};
use data_core::ingest::{AccountDirectory, IngestRuntime, PgAccountDirectory, RedisStreamBus};
use redis::AsyncCommands;
use redis::streams::{StreamPendingCountReply, StreamRangeReply};
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use tokio::sync::watch;

mod common;

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.is_empty())
}

fn require(names: &[&str]) -> Option<Vec<String>> {
    let values: Vec<Option<String>> = names.iter().map(|name| env(name)).collect();
    if values.iter().all(Option::is_some) {
        return Some(values.into_iter().flatten().collect());
    }
    assert!(
        env("REQUIRE_INTEGRATION").as_deref() != Some("1"),
        "integration environment missing: {names:?}"
    );
    eprintln!("skipped: needs {names:?}");
    None
}

// The clock alone is not enough: on macOS it ticks in microseconds, so two tests starting together got the same name.
static NEXT_NAME: AtomicUsize = AtomicUsize::new(0);

fn unique(prefix: &str) -> String {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let next = NEXT_NAME.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{nanos}-{}-{next}", std::process::id())
}

fn migration_up(file: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../db/migrations")
        .join(file);
    let sql = std::fs::read_to_string(&path).unwrap_or_else(|err| panic!("{}: {err}", path.display()));
    let up = sql.split_once("-- migrate:up").expect("up marker").1;
    up.split_once("-- migrate:down").map_or(up, |parts| parts.0).to_owned()
}

struct TestSchema {
    pool: PgPool,
    admin: PgPool,
    name: String,
}

impl TestSchema {
    // A private schema holding the real catalog and FX migrations, so tests never touch shared tables.
    async fn create(url: &str) -> Self {
        let name = unique("it_core001").replace('-', "_");
        let admin = PgPoolOptions::new().max_connections(1).connect(url).await.unwrap();
        sqlx::query(&format!("CREATE SCHEMA {name}"))
            .execute(&admin)
            .await
            .unwrap();
        let path = format!("SET search_path TO {name}");
        let pool = PgPoolOptions::new()
            .max_connections(4)
            .after_connect(move |connection, _| {
                let path = path.clone();
                Box::pin(async move {
                    sqlx::query(&path).execute(&mut *connection).await?;
                    Ok(())
                })
            })
            .connect(url)
            .await
            .unwrap();
        for file in [
            "20261213000100_create_apps_and_ad_platforms.sql",
            "20261213000110_create_credentials_and_ad_accounts.sql",
            "20261213000230_create_fx_daily_rates.sql",
            "20261214170001_cat_004_allow_apps_without_monetization.sql",
            "20261214170002_cat_005_rename_apps_bundle_id_to_store_id.sql",
        ] {
            sqlx::raw_sql(&migration_up(file))
                .execute(&pool)
                .await
                .unwrap_or_else(|err| panic!("{file}: {err}"));
        }
        Self { pool, admin, name }
    }

    async fn insert_account(&self, platform: &str, external_id: &str, currency: &str, timezone: &str) {
        sqlx::query(
            "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone) \
             VALUES ($1, $2, 'Test', $3, $4)",
        )
        .bind(platform)
        .bind(external_id)
        .bind(currency)
        .bind(timezone)
        .execute(&self.pool)
        .await
        .unwrap();
    }

    async fn insert_rate(&self, date: &str, source: &str, target: &str, rate: &str, provider: &str, is_override: bool) {
        sqlx::query(
            "INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider, is_override) \
             VALUES ($1::date, $2, $3, $4::numeric, $5, $6)",
        )
        .bind(date)
        .bind(source)
        .bind(target)
        .bind(rate)
        .bind(provider)
        .bind(is_override)
        .execute(&self.pool)
        .await
        .unwrap();
    }

    async fn drop_schema(self) {
        self.pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {} CASCADE", self.name))
            .execute(&self.admin)
            .await
            .unwrap();
    }
}

fn dec(text: &str) -> rust_decimal::Decimal {
    text.parse().unwrap()
}

fn date(text: &str) -> chrono::NaiveDate {
    chrono::NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

#[tokio::test]
async fn postgres_lookups_find_accounts_and_the_effective_fx_rate() {
    let Some(vars) = require(&["DATABASE_URL"]) else { return };
    let schema = TestSchema::create(&vars[0]).await;
    schema
        .insert_account("meta", "act_1", "VND", "America/Los_Angeles")
        .await;
    schema
        .insert_rate("2026-12-11", "USD", "VND", "25300", "vietcombank", false)
        .await;
    schema
        .insert_rate("2026-12-12", "USD", "VND", "25400", "vietcombank", false)
        .await;
    schema
        .insert_rate("2026-12-12", "USD", "VND", "25500", "override", true)
        .await;
    schema
        .insert_rate("2026-12-10", "THB", "USD", "33.5", "open_er_api", false)
        .await;

    let directory = PgAccountDirectory::new(schema.pool.clone());
    let found = directory.find("meta", "act_1").await.unwrap().expect("account exists");
    assert_eq!(
        (found.currency.as_str(), found.timezone.as_str()),
        ("VND", "America/Los_Angeles")
    );
    assert!(found.ad_account_id.is_some());
    assert!(directory.find("meta", "nope").await.unwrap().is_none());
    assert!(
        directory.find("google", "act_1").await.unwrap().is_none(),
        "the platform is part of the key"
    );

    let rates = PgFxRates::new(schema.pool.clone());
    let on_12 = rates
        .latest_on_or_before("VND", date("2026-12-12"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (on_12.rate_date, on_12.rate),
        (date("2026-12-12"), dec("25500")),
        "override wins"
    );
    let on_11 = rates
        .latest_on_or_before("VND", date("2026-12-11"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(on_11.rate, dec("25300"));
    assert!(
        rates
            .latest_on_or_before("VND", date("2026-12-10"))
            .await
            .unwrap()
            .is_none()
    );
    let thb = rates
        .latest_on_or_before("THB", date("2026-12-12"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (thb.rate_date, thb.rate),
        (date("2026-12-10"), dec("33.5")),
        "reads the fixture orientation too"
    );

    let exact = fx::quote(&rates, "VND", date("2026-12-12")).await.unwrap();
    assert!(!exact.provisional);
    let fallback = fx::quote(&rates, "VND", date("2026-12-13")).await.unwrap();
    assert!(fallback.provisional && fallback.rate_date == date("2026-12-12"));
    let usd = fx::quote(&rates, "USD", date("2026-12-13")).await.unwrap();
    assert_eq!(usd.rate, dec("1"));
    assert!(matches!(
        fx::quote(&rates, "VND", date("2026-12-01")).await,
        Err(fx::FxFailure::NoRate { .. })
    ));
    schema.drop_schema().await;
}

#[tokio::test]
async fn a_published_event_lands_on_the_stream_as_contract_json_in_the_payload_field() {
    let Some(vars) = require(&["REDIS_URL"]) else { return };
    let url = &vars[0];
    let stream = unique("it.events");
    let events = RedisEventPublisher::connect(url, &stream).await.unwrap();
    let event = platform_mapping_changed(
        sqlx::types::Uuid::from_u128(1),
        chrono::Utc::now(),
        sqlx::types::Uuid::from_u128(2),
        None,
        Some(sqlx::types::Uuid::from_u128(3)),
    )
    .unwrap();
    events.publish(&event).await.unwrap();

    let client = redis::Client::open(url.as_str()).unwrap();
    let mut con = client.get_multiplexed_async_connection().await.unwrap();
    let range: StreamRangeReply = con.xrange_all(&stream).await.unwrap();
    assert_eq!(range.ids.len(), 1);
    let payload: String = range.ids[0].get("payload").unwrap();
    let parsed: Event = serde_json::from_str(&payload).unwrap();
    assert_eq!(parsed, event);
    let _: i64 = con.del(&stream).await.unwrap();
}

#[tokio::test]
async fn redis_stream_claims_idle_messages_from_a_crashed_consumer_and_dead_letters_atomically() {
    let Some(vars) = require(&["REDIS_URL"]) else { return };
    let url = &vars[0];
    let stream = unique("it.ingest.raw");
    let dead = format!("{stream}.dead");
    let group = "it-group";
    let wait = Duration::from_millis(100);
    let a = RedisStreamBus::connect(url, &stream, group, "consumer-a", &dead, wait)
        .await
        .unwrap();
    let b = RedisStreamBus::connect(url, &stream, group, "consumer-b", &dead, wait)
        .await
        .unwrap();
    a.ensure_group().await.unwrap();
    a.ensure_group().await.expect("an existing group is not an error");

    let client = redis::Client::open(url.as_str()).unwrap();
    let mut con = client.get_multiplexed_async_connection().await.unwrap();
    let mut ids = Vec::new();
    for payload in ["one", "two", "three"] {
        let id: String = con.xadd(&stream, "*", &[("payload", payload)]).await.unwrap();
        ids.push(id);
    }

    let read = a.read_new(10, wait).await.unwrap();
    assert_eq!(read.iter().map(|entry| entry.id.clone()).collect::<Vec<_>>(), ids);
    assert!(read.iter().all(|entry| entry.delivery_count == 1));
    assert_eq!(read[0].payload(), Some("one"));
    assert!(
        a.read_new(10, Duration::from_millis(50)).await.unwrap().is_empty(),
        "nothing new, nothing re-delivered"
    );

    // Consumer A read three messages and "crashed" without acknowledging. B takes them over once they are idle.
    assert!(
        b.claim_idle(Duration::from_secs(60), 10).await.unwrap().is_empty(),
        "not idle long enough yet"
    );
    tokio::time::sleep(Duration::from_millis(150)).await;
    let claimed = b.claim_idle(Duration::from_millis(100), 10).await.unwrap();
    assert_eq!(claimed.iter().map(|entry| entry.id.clone()).collect::<Vec<_>>(), ids);
    assert!(
        claimed.iter().all(|entry| entry.delivery_count == 2),
        "a claim counts as a delivery"
    );

    b.ack(&ids[0]).await.unwrap();
    let letter = DeadLetter {
        code: "validation_failed",
        detail: "spend is negative".to_owned(),
        issues_json: Some(r#"[{"row":0}]"#.to_owned()),
        issue_total: 1,
        delivery_count: 2,
    };
    b.dead_letter(&claimed[1], &letter).await.unwrap();

    let pending: StreamPendingCountReply = con.xpending_count(&stream, group, "-", "+", 10).await.unwrap();
    assert_eq!(
        pending.ids.iter().map(|entry| entry.id.clone()).collect::<Vec<_>>(),
        vec![ids[2].clone()]
    );
    let dead_entries: StreamRangeReply = con.xrange_all(&dead).await.unwrap();
    assert_eq!(dead_entries.ids.len(), 1);
    let entry = &dead_entries.ids[0];
    let field = |name: &str| {
        entry
            .get::<String>(name)
            .unwrap_or_else(|| panic!("dead letter has no {name}"))
    };
    assert_eq!(field("original_id"), ids[1]);
    assert_eq!(field("reason"), "validation_failed");
    assert_eq!(field("detail"), "spend is negative");
    assert_eq!(field("payload"), "two");
    assert_eq!(field("issue_total"), "1");

    let big = "x".repeat(200_000);
    let _: String = con.xadd(&stream, "*", &[("payload", big.as_str())]).await.unwrap();
    let oversized = a.read_new(10, wait).await.unwrap().remove(0);
    a.dead_letter(&oversized, &letter).await.unwrap();
    let all: StreamRangeReply = con.xrange_all(&dead).await.unwrap();
    assert!(
        all.ids[1].get::<String>("payload").unwrap().len() <= 64 * 1024,
        "the dead-letter copy of a payload is capped"
    );

    let _: i64 = con.del(&[stream.as_str(), dead.as_str()]).await.unwrap();
}

fn s3_client(endpoint: &str, key: &str, secret: &str) -> aws_sdk_s3::Client {
    let config = aws_sdk_s3::Config::builder()
        .behavior_version(BehaviorVersion::latest())
        .region(Region::new("us-east-1"))
        .endpoint_url(endpoint)
        .force_path_style(true)
        .credentials_provider(Credentials::new(key, secret, None, None, "it"))
        .request_checksum_calculation(RequestChecksumCalculation::WhenRequired)
        .response_checksum_validation(ResponseChecksumValidation::WhenRequired)
        .build();
    aws_sdk_s3::Client::from_conf(config)
}

async fn put_object(client: &aws_sdk_s3::Client, bucket: &str, key: &str, bytes: Vec<u8>) {
    client
        .put_object()
        .bucket(bucket)
        .key(key)
        .body(ByteStream::from(bytes))
        .send()
        .await
        .unwrap();
}

// The bucket is shared and may hold real data, so a test deletes only the keys it wrote and never the bucket.
async fn delete_written(client: &aws_sdk_s3::Client, bucket: &str, keys: &[String]) {
    for key in keys {
        client.delete_object().bucket(bucket).key(key).send().await.unwrap();
    }
}

fn r2_config(vars: &[String], bucket: &str) -> R2Config {
    R2Config {
        endpoint: vars[0].clone(),
        region: "us-east-1".to_owned(),
        access_key_id: vars[1].clone(),
        secret_access_key: vars[2].clone(),
        bucket: bucket.to_owned(),
    }
}

const R2_VARS: [&str; 4] = [
    "R2_ENDPOINT",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_RAW",
];

#[tokio::test]
async fn r2_store_reads_objects_by_key_and_enforces_the_size_limit() {
    let Some(vars) = require(&R2_VARS) else { return };
    let admin = s3_client(&vars[0], &vars[1], &vars[2]);
    let bucket = vars[3].clone();
    let key = "raw/meta/2026-12-12/act_1_abc.json.zst".to_owned();
    assert!(
        admin.head_object().bucket(&bucket).key(&key).send().await.is_err(),
        "refusing to overwrite an existing object {key}"
    );
    let body = compress(br#"{"data":[]}"#);
    put_object(&admin, &bucket, &key, body.clone()).await;

    let store = R2ObjectStore::new(&r2_config(&vars, &bucket));
    assert_eq!(store.get(&key, 1024).await.unwrap(), body);
    assert_eq!(
        store.get("raw/meta/2026-12-12/absent.json.zst", 1024).await,
        Err(ObjectStoreError::NotFound)
    );
    assert_eq!(store.get(&key, 4).await, Err(ObjectStoreError::TooLarge { limit: 4 }));
    delete_written(&admin, &bucket, &[key]).await;
}

#[derive(Default)]
struct CollectingSink {
    batches: Mutex<Vec<NormalizedBatch>>,
}

#[async_trait]
impl BatchSink for CollectingSink {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        self.batches.lock().unwrap().push(batch.clone());
        Ok(())
    }
}

#[tokio::test]
async fn end_to_end_consumer_normalizes_a_fixture_claims_an_orphan_and_dead_letters_bad_messages() {
    let Some(vars) = require(&[
        "DATABASE_URL",
        "REDIS_URL",
        "R2_ENDPOINT",
        "R2_ACCESS_KEY_ID",
        "R2_SECRET_ACCESS_KEY",
        "R2_BUCKET_RAW",
    ]) else {
        return;
    };
    let (database_url, redis_url) = (vars[0].clone(), vars[1].clone());
    let r2 = [vars[2].clone(), vars[3].clone(), vars[4].clone(), vars[5].clone()];

    let schema = TestSchema::create(&database_url).await;
    let account = "act_9900000141001";
    schema
        .insert_account("meta", account, "USD", "America/Los_Angeles")
        .await;

    let admin = s3_client(&r2[0], &r2[1], &r2[2]);
    let bucket = r2[3].clone();

    let fixture = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures/dst-fall-back-los-angeles/input/meta_insights.json");
    let good_bytes = std::fs::read(fixture).unwrap();
    let mut negative: serde_json::Value = serde_json::from_slice(&good_bytes).unwrap();
    negative["data"][1]["spend"] = serde_json::json!("-6.00");
    let negative_bytes = serde_json::to_vec(&negative).unwrap();

    let mut keys = Vec::new();
    let mut publish_payload = |bytes: &[u8], date: &str| {
        let message = message_for_payload("meta", account, "delivery", date, false, bytes);
        keys.push((message.r2_key.as_str().to_owned(), compress(bytes)));
        serde_json::to_string(&message).unwrap()
    };
    let good_message = publish_payload(&good_bytes, "2026-11-01");
    let negative_message = publish_payload(&negative_bytes, "2026-11-02");
    for (key, body) in &keys {
        assert!(
            admin.head_object().bucket(&bucket).key(key).send().await.is_err(),
            "refusing to overwrite an existing object {key}"
        );
        put_object(&admin, &bucket, key, body.clone()).await;
    }

    let stream = unique("it.e2e.raw");
    let dead = format!("{stream}.dead");
    let group = "it-e2e";
    let values: HashMap<&str, String> = HashMap::from([
        ("DATABASE_URL", database_url.clone()),
        ("REDIS_URL", redis_url.clone()),
        ("R2_ENDPOINT", r2[0].clone()),
        ("R2_ACCESS_KEY_ID", r2[1].clone()),
        ("R2_SECRET_ACCESS_KEY", r2[2].clone()),
        ("R2_BUCKET_RAW", bucket.clone()),
        ("INGEST_STREAM", stream.clone()),
        ("INGEST_GROUP", group.to_owned()),
        ("INGEST_DEAD_LETTER_STREAM", dead.clone()),
        ("INGEST_CONSUMER_NAME", "e2e-consumer".to_owned()),
        ("INGEST_BLOCK_MS", "100".to_owned()),
        ("INGEST_CLAIM_IDLE_MS", "300".to_owned()),
    ]);
    let mut config = IngestConfig::from_lookup(|name| values.get(name).cloned()).unwrap();
    // The runtime reads Postgres through the private schema of this test.
    config.database_url = format!(
        "{database_url}{}options=-c%20search_path%3D{}",
        if database_url.contains('?') { "&" } else { "?" },
        schema.name
    );

    let client = redis::Client::open(redis_url.as_str()).unwrap();
    let mut con = client.get_multiplexed_async_connection().await.unwrap();
    let _: String = con
        .xadd(&stream, "*", &[("payload", good_message.as_str())])
        .await
        .unwrap();

    let mut registry = NormalizerRegistry::new();
    registry.register("meta", IngestRawKind::Delivery, Arc::new(common::MetaFixtureNormalizer));
    let sink = Arc::new(CollectingSink::default());
    let runtime = Arc::new(IngestRuntime::connect(&config, registry, sink.clone()).await.unwrap());

    // A consumer that took the good message and died: it stays in the pending list until the runtime claims it.
    let ghost: redis::Value = redis::cmd("XREADGROUP")
        .arg("GROUP")
        .arg(group)
        .arg("ghost")
        .arg("COUNT")
        .arg(1)
        .arg("STREAMS")
        .arg(&stream)
        .arg(">")
        .query_async(&mut con)
        .await
        .unwrap();
    assert!(
        !matches!(ghost, redis::Value::Nil),
        "the ghost consumer must own the message"
    );

    let _: String = con
        .xadd(&stream, "*", &[("payload", "{ this is not json")])
        .await
        .unwrap();
    let _: String = con
        .xadd(&stream, "*", &[("payload", negative_message.as_str())])
        .await
        .unwrap();

    let (stop, shutdown) = watch::channel(false);
    let running = tokio::spawn({
        let runtime = runtime.clone();
        async move { runtime.run(shutdown).await }
    });

    let mut dead_entries: StreamRangeReply = StreamRangeReply::default();
    for _ in 0..150 {
        dead_entries = con.xrange_all(&dead).await.unwrap();
        if sink.batches.lock().unwrap().len() == 1 && dead_entries.ids.len() == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    stop.send(true).unwrap();
    tokio::time::timeout(Duration::from_secs(10), running)
        .await
        .expect("consumer stops on shutdown")
        .unwrap();

    let (batch_count, slots) = {
        let batches = sink.batches.lock().unwrap();
        assert_eq!(
            batches.len(),
            1,
            "the orphaned message was claimed and processed exactly once"
        );
        let slots: Vec<(String, u8)> = batches[0]
            .rows
            .iter()
            .filter_map(FactRow::as_delivery)
            .map(|fact| (fact.reporting_date.to_string(), fact.reporting_hour))
            .collect();
        (batches.len(), slots)
    };
    assert_eq!(batch_count, 1);
    assert_eq!(
        slots,
        (13..=17)
            .map(|hour| ("2026-11-01".to_owned(), hour))
            .collect::<Vec<_>>()
    );

    let reasons: Vec<String> = dead_entries
        .ids
        .iter()
        .map(|entry| entry.get::<String>("reason").unwrap())
        .collect();
    assert_eq!(
        reasons,
        vec!["malformed_message".to_owned(), "validation_failed".to_owned()]
    );
    let issues = dead_entries.ids[1].get::<String>("issues").unwrap();
    assert!(issues.contains("spend_negative"), "{issues}");

    let pending: StreamPendingCountReply = con.xpending_count(&stream, group, "-", "+", 10).await.unwrap();
    assert!(
        pending.ids.is_empty(),
        "every message was acknowledged or dead-lettered"
    );

    let _: i64 = con.del(&[stream.as_str(), dead.as_str()]).await.unwrap();
    let object_keys: Vec<String> = keys.into_iter().map(|(key, _)| key).collect();
    delete_written(&admin, &bucket, &object_keys).await;
    schema.drop_schema().await;
}
