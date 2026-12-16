// Integration test against a real Postgres: the Adjust matching queries run on the real catalog tables, and the
// records of the Adjust fixtures are stored into the real fact tables to prove that Pending is NULL and Zero is 0 in
// the database and that SKAN reaches fact_skan_daily only. Needs DATABASE_URL and is skipped with a note when it is
// missing; set REQUIRE_INTEGRATION=1 to turn that into a failure. The test works in its own schema and drops it
// afterwards.
//
// The writer of CORE-004 owns the production INSERT; the statements here are the minimum needed to look at the stored
// shape and only exist in this test.

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use contracts::ingest_raw_v1::IngestRawKind;
use data_core::normalizers::adjust::testing::facts_of;
use data_core::normalizers::adjust::{
    AdjustDirectory, AdjustSettings, CohortRecord, PgAdjustDirectory, ResolvedBatch, SkanRecord, resolve_batch,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use sqlx::types::Uuid;

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.is_empty())
}

fn database_url() -> Option<String> {
    let url = env("DATABASE_URL");
    assert!(
        url.is_some() || env("REQUIRE_INTEGRATION").as_deref() != Some("1"),
        "integration environment missing: DATABASE_URL"
    );
    if url.is_none() {
        eprintln!("skipped: needs DATABASE_URL");
    }
    url
}

// The clock alone is not enough: on macOS it ticks in microseconds, so two tests starting together got the same name.
static NEXT_SCHEMA: AtomicUsize = AtomicUsize::new(0);

fn unique(prefix: &str) -> String {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    let next = NEXT_SCHEMA.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}_{nanos}_{}_{next}", std::process::id())
}

fn migration_up(file: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../db/migrations")
        .join(file);
    let sql = fs::read_to_string(&path).unwrap_or_else(|err| panic!("{}: {err}", path.display()));
    let up = sql.split_once("-- migrate:up").expect("up marker").1;
    up.split_once("-- migrate:down").map_or(up, |parts| parts.0).to_owned()
}

fn fixture(path: &str) -> Value {
    let full = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures")
        .join(path);
    serde_json::from_str(&fs::read_to_string(&full).unwrap_or_else(|err| panic!("{}: {err}", full.display()))).unwrap()
}

// campaign external id, installs, mmp_clicks, ad_rev d3, iap_rev d1, ad_rev d7, finalized
type StoredCohort = (
    String,
    Option<i64>,
    Option<i64>,
    Option<String>,
    Option<String>,
    Option<String>,
    bool,
);

struct TestSchema {
    pool: PgPool,
    admin: PgPool,
    name: String,
}

impl TestSchema {
    async fn create(url: &str) -> Self {
        let name = unique("it_core003");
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
            "20261213000120_create_creatives_and_platform_media.sql",
            "20261213000130_create_campaigns_ad_sets_and_ads.sql",
            "20261213000140_create_adjust_maps.sql",
            "20261213000210_create_fact_cohort_and_revenue_tables.sql",
            "20261214170001_cat_004_allow_apps_without_monetization.sql",
            "20261214170002_cat_005_rename_apps_bundle_id_to_store_id.sql",
        ] {
            sqlx::raw_sql(&migration_up(file))
                .execute(&pool)
                .await
                .unwrap_or_else(|err| panic!("{file}: {err}"));
        }
        // The monthly partitions belong to ensure_fact_partitions in the public schema; a default partition keeps the
        // test inside its own schema.
        for table in ["fact_cohort_daily", "fact_skan_daily"] {
            sqlx::raw_sql(&format!("CREATE TABLE {table}_rest PARTITION OF {table} DEFAULT"))
                .execute(&pool)
                .await
                .unwrap();
        }
        Self { pool, admin, name }
    }

    async fn drop(self) {
        self.pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {} CASCADE", self.name))
            .execute(&self.admin)
            .await
            .unwrap();
    }

    async fn insert_app(&self, store_id: &str, os: &str, token: &str) -> Uuid {
        let app: Uuid = sqlx::query_scalar(
            "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, $2, 'Puzzle', 'hybrid') RETURNING id",
        )
        .bind(store_id)
        .bind(os)
        .fetch_one(&self.pool)
        .await
        .unwrap();
        sqlx::query("INSERT INTO adjust_app_map (app_id, adjust_app_token) VALUES ($1, $2)")
            .bind(app)
            .bind(token)
            .execute(&self.pool)
            .await
            .unwrap();
        app
    }

    async fn insert_account(&self, external_id: &str) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone) \
             VALUES ('meta', $1, 'Test', 'USD', 'Asia/Ho_Chi_Minh') RETURNING id",
        )
        .bind(external_id)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    async fn insert_campaign(&self, account: Uuid, external_id: &str, app: Option<Uuid>) -> Uuid {
        sqlx::query_scalar(
            "INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, name, status) \
             VALUES ('meta', $1, $2, $3, 'Campaign', 'active') RETURNING id",
        )
        .bind(account)
        .bind(external_id)
        .bind(app)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    async fn insert_cohort(&self, record: &CohortRecord) {
        sqlx::query(
            "INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os, is_skan, \
             attributed_installs, ad_rev, iap_rev, sub_rev, retention, mmp_clicks, mmp_impressions, finalized) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
        )
        .bind(record.install_date)
        .bind(record.campaign_id)
        .bind(record.creative_id)
        .bind(record.app_id)
        .bind(record.os.as_str())
        .bind(record.is_skan)
        .bind(record.attributed_installs)
        .bind(record.ad_rev.to_json())
        .bind(record.iap_rev.to_json())
        .bind(record.sub_rev.to_json())
        .bind(record.retention.to_json())
        .bind(record.mmp_clicks)
        .bind(record.mmp_impressions)
        .bind(record.finalized)
        .execute(&self.pool)
        .await
        .unwrap();
    }

    async fn insert_skan(&self, record: &SkanRecord) {
        sqlx::query(
            "INSERT INTO fact_skan_daily (postback_date, campaign_id, app_id, installs, conversion_values, \
             revenue_estimated, estimated) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(record.postback_date)
        .bind(record.campaign_id)
        .bind(record.app_id)
        .bind(record.installs)
        .bind(serde_json::to_value(&record.conversion_values).unwrap())
        .bind(record.revenue_estimated)
        .bind(record.estimated)
        .execute(&self.pool)
        .await
        .unwrap();
    }

    async fn count(&self, table: &str) -> i64 {
        sqlx::query_scalar(&format!("SELECT count(*) FROM {table}"))
            .fetch_one(&self.pool)
            .await
            .unwrap()
    }
}

async fn resolve(schema: &TestSchema, kind: IngestRawKind, payload: &Value) -> ResolvedBatch {
    let facts = facts_of(kind, payload, AdjustSettings::default()).await;
    resolve_batch(&PgAdjustDirectory::new(schema.pool.clone()), &facts)
        .await
        .unwrap()
}

#[tokio::test]
async fn null_and_zero_survive_a_round_trip_through_the_real_fact_table() {
    let Some(url) = database_url() else { return };
    let schema = TestSchema::create(&url).await;
    let app = schema
        .insert_app("com.example.puzzle", "android", "demo_adjust_token_puzzle_android")
        .await;
    let account = schema.insert_account("act_9900000031001").await;
    for id in ["9900000032001", "9900000032002", "9900000032003"] {
        schema.insert_campaign(account, id, Some(app)).await;
    }

    let report = fixture("adjust-null-vs-zero/input/adjust_report.json");
    let batch = resolve(&schema, IngestRawKind::Cohort, &report).await;
    assert!(batch.unmatched.is_empty(), "{:?}", batch.unmatched);
    for record in &batch.cohorts {
        schema.insert_cohort(record).await;
    }

    let rows: Vec<StoredCohort> = sqlx::query_as(
        "SELECT c.external_id, f.attributed_installs, f.mmp_clicks, f.ad_rev ->> 'd3', f.iap_rev ->> 'd1', \
                f.ad_rev ->> 'd7', f.finalized \
         FROM fact_cohort_daily f JOIN campaigns c ON c.id = f.campaign_id ORDER BY c.external_id",
    )
    .fetch_all(&schema.pool)
    .await
    .unwrap();
    // cohort A: no installs yet. Pending is NULL, and a JSON null for every revenue age.
    assert_eq!(rows[0].0, "9900000032001");
    assert_eq!(rows[0].1, None, "Pending installs are NULL in the database");
    assert_eq!(rows[0].2, Some(40));
    assert_eq!(rows[0].3, None);
    // cohort B: d3 revenue is not reachable yet (explicit null from Adjust), the Zero of IAP d1 is the string "0".
    assert_eq!(rows[1].1, Some(150));
    assert_eq!(rows[1].3, None, "a Pending revenue age is a JSON null");
    assert_eq!(
        rows[1].4.as_deref(),
        Some("0"),
        "a Zero revenue is the decimal string 0"
    );
    // cohort C: Adjust confirmed 0 installs and 0 revenue.
    assert_eq!(rows[2].1, Some(0), "Zero installs are 0 in the database, not NULL");
    assert_eq!(rows[2].3.as_deref(), Some("0"));
    assert_eq!(
        rows[2].5, None,
        "an age Adjust has not reached stays Pending even next to Zero ages"
    );
    assert!(rows.iter().all(|row| !row.6));

    let pending_installs: i64 =
        sqlx::query_scalar("SELECT count(*) FROM fact_cohort_daily WHERE attributed_installs IS NULL")
            .fetch_one(&schema.pool)
            .await
            .unwrap();
    let zero_installs: i64 = sqlx::query_scalar("SELECT count(*) FROM fact_cohort_daily WHERE attributed_installs = 0")
        .fetch_one(&schema.pool)
        .await
        .unwrap();
    assert_eq!((pending_installs, zero_installs), (1, 1));
    schema.drop().await;
}

#[tokio::test]
async fn skan_is_stored_in_fact_skan_daily_only_and_the_cohort_keeps_the_adjust_installs() {
    let Some(url) = database_url() else { return };
    let schema = TestSchema::create(&url).await;
    let app = schema
        .insert_app("com.example.puzzle", "ios", "demo_adjust_token_puzzle_ios")
        .await;
    let account = schema.insert_account("act_9900000041001").await;
    schema.insert_campaign(account, "9900000042001", Some(app)).await;

    let case = "ios-skan-late-48h/input/step-2";
    let cohort = resolve(
        &schema,
        IngestRawKind::Cohort,
        &fixture(&format!("{case}/adjust_report.json")),
    )
    .await;
    let skan = resolve(
        &schema,
        IngestRawKind::Skan,
        &fixture(&format!("{case}/adjust_skan_report.json")),
    )
    .await;
    assert!(
        cohort.skan.is_empty() && skan.cohorts.is_empty(),
        "each payload kind fills its own records only"
    );
    for record in &cohort.cohorts {
        schema.insert_cohort(record).await;
    }
    for record in &skan.skan {
        schema.insert_skan(record).await;
    }

    assert_eq!(schema.count("fact_cohort_daily").await, 1);
    assert_eq!(schema.count("fact_skan_daily").await, 1);
    let (installs, is_skan): (Option<i64>, bool) =
        sqlx::query_as("SELECT attributed_installs, is_skan FROM fact_cohort_daily")
            .fetch_one(&schema.pool)
            .await
            .unwrap();
    assert_eq!(
        (installs, is_skan),
        (Some(10), false),
        "the Adjust value, not 10 + 7, and never flagged SKAN"
    );
    let (postback, skan_installs, values, revenue, estimated): (chrono::NaiveDate, i64, Value, Option<String>, bool) =
        sqlx::query_as(
            "SELECT postback_date, installs, conversion_values, revenue_estimated::text, estimated \
             FROM fact_skan_daily",
        )
        .fetch_one(&schema.pool)
        .await
        .unwrap();
    assert_eq!(postback.to_string(), "2026-12-12");
    assert_eq!(skan_installs, 7);
    assert_eq!(values, json!({"0": 2, "5": 3, "12": 2}));
    assert_eq!(revenue.as_deref(), Some("7.500000"));
    assert!(estimated);
    schema.drop().await;
}

#[tokio::test]
async fn matching_queries_use_the_adjust_campaign_map_the_platform_id_and_the_creative_tables() {
    let Some(url) = database_url() else { return };
    let schema = TestSchema::create(&url).await;
    let app = schema.insert_app("com.example.puzzle", "android", "tok_a").await;
    let other_app = schema.insert_app("com.example.other", "android", "tok_b").await;
    let account = schema.insert_account("act_1").await;
    let by_platform_id = schema.insert_campaign(account, "net-1", Some(app)).await;
    let mapped = schema.insert_campaign(account, "plat-2", Some(app)).await;
    let _foreign = schema.insert_campaign(account, "net-foreign", Some(other_app)).await;
    sqlx::query(
        "INSERT INTO adjust_campaign_map (campaign_id, adjust_network, adjust_campaign_key) \
         VALUES ($1, 'meta', 'adj-key-2')",
    )
    .bind(mapped)
    .execute(&schema.pool)
    .await
    .unwrap();

    let creative: Uuid = sqlx::query_scalar("INSERT INTO creatives (display_name) VALUES ('Hook A') RETURNING id")
        .fetch_one(&schema.pool)
        .await
        .unwrap();
    let media: Uuid = sqlx::query_scalar(
        "INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, creative_id) \
         VALUES ('meta', $1, 'video-1', 'video', $2) RETURNING id",
    )
    .bind(account)
    .bind(creative)
    .fetch_one(&schema.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO ads (campaign_id, external_id, name, platform_media_id, status) \
         VALUES ($1, 'ad-1', 'Ad', $2, 'active')",
    )
    .bind(by_platform_id)
    .bind(media)
    .execute(&schema.pool)
    .await
    .unwrap();

    let directory = PgAdjustDirectory::new(schema.pool.clone());
    let apps = directory
        .apps_by_token(&["tok_a".to_owned(), "tok_none".to_owned()])
        .await
        .unwrap();
    assert_eq!(apps.len(), 1);
    assert_eq!(apps["tok_a"].app_id, app);

    let keys = ["adj-key-2".to_owned(), "net-1".to_owned()];
    let mapped_found = directory.campaigns_by_adjust_key(&keys).await.unwrap();
    assert_eq!(mapped_found["adj-key-2"][0].campaign_id, mapped);
    assert!(!mapped_found.contains_key("net-1"), "net-1 is not an Adjust key");
    let external = directory.campaigns_by_external_id(&keys).await.unwrap();
    assert_eq!(external["net-1"][0].campaign_id, by_platform_id);
    assert_eq!(external["net-1"][0].app_id, Some(app));

    let creatives = directory
        .creatives_by_external_id(&["ad-1".to_owned(), "video-1".to_owned()])
        .await
        .unwrap();
    assert_eq!(creatives["ad-1"][0].creative_id, creative);
    assert_eq!(creatives["ad-1"][0].campaign_id, Some(by_platform_id));
    assert_eq!(creatives["video-1"][0].campaign_id, None);

    let line = |campaign: &str, installs: &str| {
        json!({
            "day": "2026-12-11",
            "campaign_id_network": campaign,
            "app_token": "tok_a",
            "os_name": "android",
            "installs": installs,
        })
    };
    let mut with_creative = line("net-1", "5");
    with_creative["creative_id_network"] = json!("ad-1");
    let report = json!({"rows": [
        with_creative,
        line("adj-key-2", "3"),
        line("net-foreign", "2"),
        line("net-none", "1"),
    ]});
    let batch = resolve(&schema, IngestRawKind::Cohort, &report).await;
    assert_eq!(batch.cohorts.len(), 2);
    assert_eq!(batch.cohorts[0].campaign_id, by_platform_id);
    assert_eq!(batch.cohorts[0].creative_id, Some(creative));
    assert_eq!(batch.cohorts[1].campaign_id, mapped);
    assert_eq!(batch.unmatched.len(), 2);
    schema.drop().await;
}
