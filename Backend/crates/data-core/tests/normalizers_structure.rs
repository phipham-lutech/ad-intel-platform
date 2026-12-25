// Structure payloads of Meta, Google and TikTok run through the real normalizers and the ingest pipeline, then into
// Postgres through `StructureSink`: Campaign, Ad and Platform Media rows, the Campaign to App mapping of spec 7.5b, and
// idempotence. Needs DATABASE_URL (skipped with a note on stderr when missing; REQUIRE_INTEGRATION=1 makes that a
// failure). The test creates a private schema with the real catalog migrations and drops it afterwards.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicUsize, Ordering},
};
use std::time::{SystemTime, UNIX_EPOCH};

use async_trait::async_trait;
use contracts::events_v1::Event;
use data_core::ingest::RecordingEvents;
use data_core::ingest::normalizer::NormalizerRegistry;
use data_core::ingest::rows::{NormalizedBatch, StructureFact};
use data_core::ingest::sink::{BatchSink, SinkError};
use data_core::ingest::store::{ObjectStoreError, RawObjectStore};
use data_core::ingest::structure::{MediaKind, SourceAd, SourceCampaign, SourceMedia, SourceStructure};
use data_core::ingest::structure_store::{PgStructureStore, StructureReport, StructureSink, StructureStore};
use data_core::ingest::testing::{StaticFx, compress, message_for_payload};
use data_core::ingest::{AccountDirectory, PgAccountDirectory, Pipeline, PipelineLimits};
use data_core::normalizers::register_ad_platform_normalizers;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use sqlx::{PgPool, Row};

static NEXT_SCHEMA: AtomicUsize = AtomicUsize::new(0);

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.is_empty())
}

fn database_url() -> Option<String> {
    let url = env("DATABASE_URL");
    if url.is_none() {
        assert!(
            env("REQUIRE_INTEGRATION").as_deref() != Some("1"),
            "integration environment missing: DATABASE_URL"
        );
        eprintln!("skipped: needs DATABASE_URL");
    }
    url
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
    async fn create(url: &str) -> Self {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let serial = NEXT_SCHEMA.fetch_add(1, Ordering::SeqCst);
        let name = format!("it_core002_{nanos}_{}_{serial}", std::process::id());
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
            "20261213000240_create_ingestion_operations_tables.sql",
            "20261214170001_cat_004_allow_apps_without_monetization.sql",
            "20261214170002_cat_005_rename_apps_bundle_id_to_store_id.sql",
            "20261214180001_cre_007_add_ads_preview_url.sql",
        ] {
            sqlx::raw_sql(&migration_up(file))
                .execute(&pool)
                .await
                .unwrap_or_else(|err| panic!("{file}: {err}"));
        }
        Self { pool, admin, name }
    }

    async fn drop_schema(self) {
        self.pool.close().await;
        sqlx::query(&format!("DROP SCHEMA {} CASCADE", self.name))
            .execute(&self.admin)
            .await
            .unwrap();
    }

    async fn insert_app(&self, store_id: &str, os: &str) -> sqlx::types::Uuid {
        sqlx::query_scalar(
            "INSERT INTO apps (store_id, os, name, monetization) VALUES ($1, $2, $1, 'iaa') RETURNING id",
        )
        .bind(store_id)
        .bind(os)
        .fetch_one(&self.pool)
        .await
        .unwrap()
    }

    async fn insert_account(&self, platform: &str, external_id: &str) {
        sqlx::query(
            "INSERT INTO ad_accounts (platform_code, external_id, name, currency, timezone) \
             VALUES ($1, $2, 'Test', 'USD', 'Asia/Ho_Chi_Minh')",
        )
        .bind(platform)
        .bind(external_id)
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

#[derive(Default)]
struct MemoryObjects {
    objects: Mutex<HashMap<String, Vec<u8>>>,
}

#[async_trait]
impl RawObjectStore for MemoryObjects {
    async fn get(&self, key: &str, _max_bytes: usize) -> Result<Vec<u8>, ObjectStoreError> {
        self.objects
            .lock()
            .unwrap()
            .get(key)
            .cloned()
            .ok_or(ObjectStoreError::NotFound)
    }
}

#[derive(Default)]
struct CountingSink {
    batches: AtomicUsize,
}

#[async_trait]
impl BatchSink for CountingSink {
    async fn write(&self, _batch: &NormalizedBatch) -> Result<(), SinkError> {
        self.batches.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

struct Harness {
    schema: TestSchema,
    objects: Arc<MemoryObjects>,
    pipeline: Pipeline,
    sink: StructureSink,
    events: Arc<RecordingEvents>,
}

impl Harness {
    async fn new(url: &str) -> Self {
        let schema = TestSchema::create(url).await;
        schema.insert_account("meta", "act_9900000011001").await;
        schema.insert_account("google", "9900000002").await;
        schema.insert_account("tiktok", "9900000111001").await;
        let objects = Arc::new(MemoryObjects::default());
        let mut registry = NormalizerRegistry::new();
        register_ad_platform_normalizers(&mut registry);
        let accounts: Arc<dyn AccountDirectory> = Arc::new(PgAccountDirectory::new(schema.pool.clone()));
        let pipeline = Pipeline::new(
            objects.clone(),
            accounts,
            Arc::new(StaticFx::new()),
            registry,
            PipelineLimits::default(),
        );
        let events = Arc::new(RecordingEvents::default());
        let sink = StructureSink::new(
            Arc::new(PgStructureStore::new(schema.pool.clone(), events.clone())),
            Arc::new(CountingSink::default()),
        );
        Self {
            schema,
            objects,
            pipeline,
            sink,
            events,
        }
    }

    // Takes the payload as the pipeline would find it on R2, normalizes it and stores its structure.
    async fn ingest(&self, source: &str, account: &str, payload: &Value) -> Result<(), SinkError> {
        let bytes = serde_json::to_vec(payload).unwrap();
        let message = message_for_payload(source, account, "structure", "2026-12-12", false, &bytes);
        self.objects
            .objects
            .lock()
            .unwrap()
            .insert(message.r2_key.to_string(), compress(&bytes));
        let batch = self
            .pipeline
            .process(&serde_json::to_string(&message).unwrap())
            .await
            .unwrap_or_else(|err| panic!("{source}: {err}"));
        self.sink.write(&batch).await
    }

    async fn app_of(&self, campaign: &str) -> Option<sqlx::types::Uuid> {
        sqlx::query_scalar("SELECT app_id FROM campaigns WHERE external_id = $1")
            .bind(campaign)
            .fetch_one(&self.schema.pool)
            .await
            .unwrap()
    }

    async fn campaign_id(&self, campaign: &str) -> String {
        sqlx::query_scalar::<_, sqlx::types::Uuid>("SELECT id FROM campaigns WHERE external_id = $1")
            .bind(campaign)
            .fetch_one(&self.schema.pool)
            .await
            .unwrap()
            .to_string()
    }

    // Each published `mapping.changed` as (campaign id, previous App, App, source).
    fn mapping_events(&self) -> Vec<(String, Option<String>, Option<String>, String)> {
        self.events
            .published
            .lock()
            .unwrap()
            .iter()
            .map(|event| {
                let Event::MappingChanged(changed) = event else {
                    panic!("unexpected event {event:?}")
                };
                let json = serde_json::to_value(changed).unwrap();
                (
                    changed.campaign_id.to_string(),
                    changed.previous_app_id.as_ref().map(ToString::to_string),
                    changed.app_id.as_ref().map(ToString::to_string),
                    json["app_mapping_source"].as_str().unwrap().to_owned(),
                )
            })
            .collect()
    }

    async fn open_alerts(&self, kind: &str) -> i64 {
        sqlx::query_scalar("SELECT count(*) FROM data_health_alerts WHERE kind = $1 AND status = 'open'")
            .bind(kind)
            .fetch_one(&self.schema.pool)
            .await
            .unwrap()
    }
}

fn meta_payload(campaign_name: &str, store_url: Option<&str>) -> Value {
    let mut puzzle = json!({
        "id": "9900000012001", "name": campaign_name, "effective_status": "ACTIVE",
        "attribution_spec": [
            {"event_type": "CLICK_THROUGH", "window_days": 7},
            {"event_type": "VIEW_THROUGH", "window_days": 1}
        ]
    });
    if let Some(url) = store_url {
        puzzle["promoted_object"] = json!({"application_id": "9900000016001", "object_store_url": url});
    }
    json!({
        "campaigns": {"data": [puzzle, {"id": "9900000012002", "name": "No app", "effective_status": "PAUSED"}]},
        "ads": {"data": [
            {"id": "9900000013001", "name": "Hook 01", "effective_status": "ACTIVE", "campaign_id": "9900000012001",
             "creative": {"video_id": "9900000015001", "thumbnail_url": "https://cdn.example.test/v1.jpg"}},
            {"id": "9900000013002", "name": "Hook 02", "effective_status": "ACTIVE", "campaign_id": "9900000012001",
             "creative": {"video_id": "9900000015001", "thumbnail_url": "https://cdn.example.test/v1.jpg"}},
            {"id": "9900000013003", "name": "Static", "effective_status": "PAUSED", "campaign_id": "9900000012002",
             "creative": {"image_hash": "9900000018hash"}}
        ]}
    })
}

const PLAY_URL: &str = "https://play.google.com/store/apps/details?id=com.example.puzzle";

#[tokio::test]
async fn meta_structure_is_stored_once_and_maps_the_campaign_to_its_app() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let puzzle_android = harness.schema.insert_app("com.example.puzzle", "android").await;
    harness.schema.insert_app("com.example.puzzle", "ios").await;

    harness
        .ingest(
            "meta",
            "act_9900000011001",
            &meta_payload("Puzzle Install", Some(PLAY_URL)),
        )
        .await
        .unwrap();

    assert_eq!(harness.schema.count("campaigns").await, 2);
    assert_eq!(harness.schema.count("ads").await, 3);
    assert_eq!(
        harness.schema.count("platform_media").await,
        2,
        "two ads share one video"
    );
    assert_eq!(harness.app_of("9900000012001").await, Some(puzzle_android));
    assert_eq!(
        harness.app_of("9900000012002").await,
        None,
        "no app id: spend is stored with app_id NULL"
    );
    let row = sqlx::query(
        "SELECT status, attribution_window, app_mapping_source FROM campaigns WHERE external_id = '9900000012001'",
    )
    .fetch_one(&harness.schema.pool)
    .await
    .unwrap();
    assert_eq!(row.get::<String, _>("status"), "ACTIVE");
    assert_eq!(
        row.get::<Option<String>, _>("attribution_window").as_deref(),
        Some("7d_click,1d_view")
    );
    assert_eq!(row.get::<String, _>("app_mapping_source"), "platform");
    let media = sqlx::query(
        "SELECT m.kind, m.thumbnail_url, count(a.id) AS ads FROM platform_media m \
         LEFT JOIN ads a ON a.platform_media_id = m.id GROUP BY m.id ORDER BY m.external_ref",
    )
    .fetch_all(&harness.schema.pool)
    .await
    .unwrap();
    let shown: Vec<(String, Option<String>, i64)> = media
        .iter()
        .map(|row| (row.get("kind"), row.get("thumbnail_url"), row.get("ads")))
        .collect();
    assert_eq!(
        shown,
        vec![
            (
                "video".to_owned(),
                Some("https://cdn.example.test/v1.jpg".to_owned()),
                2
            ),
            ("image".to_owned(), None, 1)
        ]
    );
    assert_eq!(harness.open_alerts("app_mapping_conflict").await, 0);
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn storing_the_same_payload_again_changes_no_row() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    harness.schema.insert_app("com.example.puzzle", "android").await;
    let payload = meta_payload("Puzzle Install", Some(PLAY_URL));
    harness.ingest("meta", "act_9900000011001", &payload).await.unwrap();

    let before: Vec<String> = sqlx::query_scalar(
        "SELECT xmin::text FROM (SELECT xmin FROM campaigns UNION ALL SELECT xmin FROM ads \
         UNION ALL SELECT xmin FROM platform_media) rows ORDER BY 1",
    )
    .fetch_all(&harness.schema.pool)
    .await
    .unwrap();
    harness.ingest("meta", "act_9900000011001", &payload).await.unwrap();
    let after: Vec<String> = sqlx::query_scalar(
        "SELECT xmin::text FROM (SELECT xmin FROM campaigns UNION ALL SELECT xmin FROM ads \
         UNION ALL SELECT xmin FROM platform_media) rows ORDER BY 1",
    )
    .fetch_all(&harness.schema.pool)
    .await
    .unwrap();
    assert_eq!(before, after, "no row version was written");
    assert_eq!(harness.schema.count("campaigns").await, 2);
    assert_eq!(harness.schema.count("ads").await, 3);
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn an_ad_stores_its_preview_link_and_a_later_payload_without_one_keeps_it() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let mut payload = meta_payload("Puzzle Install", None);
    payload["ads"]["data"][0]["preview_shareable_link"] = json!("https://fb.me/preview01");
    harness.ingest("meta", "act_9900000011001", &payload).await.unwrap();
    let preview = || async {
        sqlx::query_scalar::<_, Option<String>>("SELECT preview_url FROM ads WHERE external_id = '9900000013001'")
            .fetch_one(&harness.schema.pool)
            .await
            .unwrap()
    };
    assert_eq!(preview().await.as_deref(), Some("https://fb.me/preview01"));

    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle Install", None))
        .await
        .unwrap();
    assert_eq!(preview().await.as_deref(), Some("https://fb.me/preview01"));
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn a_renamed_campaign_updates_its_row_and_keeps_its_identity() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Old name", None))
        .await
        .unwrap();
    let id_before: sqlx::types::Uuid =
        sqlx::query_scalar("SELECT id FROM campaigns WHERE external_id = '9900000012001'")
            .fetch_one(&harness.schema.pool)
            .await
            .unwrap();
    harness
        .ingest("meta", "act_9900000011001", &meta_payload("New name", None))
        .await
        .unwrap();
    let row = sqlx::query("SELECT id, name FROM campaigns WHERE external_id = '9900000012001'")
        .fetch_one(&harness.schema.pool)
        .await
        .unwrap();
    assert_eq!(row.get::<sqlx::types::Uuid, _>("id"), id_before);
    assert_eq!(row.get::<String, _>("name"), "New name");
    assert_eq!(harness.schema.count("campaigns").await, 2);
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn a_payload_that_no_longer_resolves_an_app_does_not_erase_the_one_an_earlier_payload_found() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let android = harness.schema.insert_app("com.example.puzzle", "android").await;
    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", Some(PLAY_URL)))
        .await
        .unwrap();
    assert_eq!(harness.app_of("9900000012001").await, Some(android));

    // An App Store link without its number names the OS only and Meta's own app id matches no App, so nothing resolves
    // this time and nothing can be added to the catalog either.
    harness
        .ingest(
            "meta",
            "act_9900000011001",
            &meta_payload("Puzzle", Some("https://apps.apple.com/us/app/puzzle")),
        )
        .await
        .unwrap();
    assert_eq!(harness.app_of("9900000012001").await, Some(android));
    assert!(harness.mapping_events().is_empty(), "the App did not change");
    assert_eq!(harness.schema.count("apps").await, 1);
    harness.schema.drop_schema().await;
}

async fn app_row(harness: &Harness, store_id: &str, os: &str) -> (sqlx::types::Uuid, String, Option<String>) {
    let row = sqlx::query("SELECT id, name, monetization FROM apps WHERE store_id = $1 AND os = $2")
        .bind(store_id)
        .bind(os)
        .fetch_one(&harness.schema.pool)
        .await
        .unwrap();
    (row.get("id"), row.get("name"), row.get("monetization"))
}

#[tokio::test]
async fn a_store_app_missing_from_the_catalog_is_added_without_monetization_and_maps_its_campaign() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;

    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", Some(PLAY_URL)))
        .await
        .unwrap();

    let (android, name, monetization) = app_row(&harness, "com.example.puzzle", "android").await;
    assert_eq!((name.as_str(), monetization), ("com.example.puzzle", None));
    assert_eq!(harness.app_of("9900000012001").await, Some(android));
    assert_eq!(
        harness.app_of("9900000012002").await,
        None,
        "no store link: still unmapped"
    );
    assert!(
        harness.mapping_events().is_empty(),
        "a new Campaign is stored with its App directly"
    );

    harness
        .ingest(
            "meta",
            "act_9900000011001",
            &meta_payload("Puzzle", Some("https://apps.apple.com/us/app/puzzle/id9900000017")),
        )
        .await
        .unwrap();
    let (ios, _, _) = app_row(&harness, "9900000017", "ios").await;
    assert_eq!(
        harness.app_of("9900000012001").await,
        Some(ios),
        "the platform now names the iOS App"
    );
    assert_eq!(harness.schema.count("apps").await, 2);
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn an_app_already_in_the_catalog_is_not_touched_by_discovery() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let android = harness.schema.insert_app("com.example.puzzle", "android").await;
    sqlx::query("UPDATE apps SET name = 'Puzzle' WHERE id = $1")
        .bind(android)
        .execute(&harness.schema.pool)
        .await
        .unwrap();

    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", Some(PLAY_URL)))
        .await
        .unwrap();

    assert_eq!(
        app_row(&harness, "com.example.puzzle", "android").await,
        (android, "Puzzle".to_owned(), Some("iaa".to_owned()))
    );
    assert_eq!(harness.schema.count("apps").await, 1);
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn an_unmapped_campaign_whose_app_joins_the_catalog_is_mapped_and_announced() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", None))
        .await
        .unwrap();
    assert_eq!(harness.app_of("9900000012001").await, None);
    assert!(
        harness.mapping_events().is_empty(),
        "a new Campaign is stored with its App directly"
    );

    let android = harness.schema.insert_app("com.example.puzzle", "android").await;
    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", Some(PLAY_URL)))
        .await
        .unwrap();
    assert_eq!(harness.app_of("9900000012001").await, Some(android));
    assert_eq!(
        harness.mapping_events(),
        vec![(
            harness.campaign_id("9900000012001").await,
            None,
            Some(android.to_string()),
            "platform".to_owned()
        )]
    );
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn a_mapping_that_cannot_be_announced_is_not_stored_and_the_batch_is_retried() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", None))
        .await
        .unwrap();

    *harness.events.fail.lock().unwrap() = true;
    let result = harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", Some(PLAY_URL)))
        .await;
    assert!(matches!(result, Err(SinkError::Transient(_))), "{result:?}");
    assert_eq!(
        harness.app_of("9900000012001").await,
        None,
        "the new mapping rolled back"
    );
    assert_eq!(
        harness.schema.count("apps").await,
        0,
        "the discovered App rolled back with it"
    );

    *harness.events.fail.lock().unwrap() = false;
    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", Some(PLAY_URL)))
        .await
        .unwrap();
    let (android, _, _) = app_row(&harness, "com.example.puzzle", "android").await;
    assert_eq!(harness.app_of("9900000012001").await, Some(android));
    assert_eq!(harness.mapping_events().len(), 1);
    harness.schema.drop_schema().await;
}

fn google_campaign(app_id: &str) -> Value {
    json!({
        "campaigns": {"results": [{"campaign": {
            "id": "9900000022001", "name": "App campaign", "status": "ENABLED",
            "appCampaignSetting": {"appId": app_id, "appStore": "GOOGLE_APP_STORE"}
        }}]}
    })
}

#[tokio::test]
async fn a_platform_campaign_that_names_another_app_follows_the_platform_and_is_reported() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let puzzle = harness.schema.insert_app("com.example.puzzle", "android").await;
    let racer = harness.schema.insert_app("com.example.racer", "android").await;
    harness
        .ingest("google", "9900000002", &google_campaign("com.example.puzzle"))
        .await
        .unwrap();
    assert_eq!(harness.app_of("9900000022001").await, Some(puzzle));

    let store = PgStructureStore::new(harness.schema.pool.clone(), harness.events.clone());
    let account: sqlx::types::Uuid = sqlx::query_scalar("SELECT id FROM ad_accounts WHERE platform_code = 'google'")
        .fetch_one(&harness.schema.pool)
        .await
        .unwrap();
    let bytes = serde_json::to_vec(&google_campaign("com.example.racer")).unwrap();
    let message = message_for_payload("google", "9900000002", "structure", "2026-12-12", false, &bytes);
    harness
        .objects
        .objects
        .lock()
        .unwrap()
        .insert(message.r2_key.to_string(), compress(&bytes));
    let batch = harness
        .pipeline
        .process(&serde_json::to_string(&message).unwrap())
        .await
        .unwrap();
    let fact = structure_fact(&batch);
    let report = store.apply(account, &fact).await.unwrap();
    assert_eq!(harness.app_of("9900000022001").await, Some(racer));
    assert_eq!(report.app_changes.len(), 1);
    assert_eq!(report.app_changes[0].campaign_external_id, "9900000022001");
    assert_eq!(report.app_changes[0].previous_app_id, Some(puzzle));
    assert_eq!(report.app_changes[0].app_id, Some(racer));
    assert!(report.conflicts.is_empty());
    assert_eq!(
        harness.mapping_events(),
        vec![(
            harness.campaign_id("9900000022001").await,
            Some(puzzle.to_string()),
            Some(racer.to_string()),
            "platform".to_owned()
        )]
    );
    harness.schema.drop_schema().await;
}

fn structure_fact(batch: &NormalizedBatch) -> data_core::ingest::rows::StructureFact {
    batch
        .rows
        .iter()
        .find_map(|row| match row {
            data_core::ingest::rows::FactRow::Structure(fact) => Some(fact.clone()),
            _ => None,
        })
        .expect("a structure fact")
}

#[tokio::test]
async fn a_manual_assignment_survives_the_payload_and_a_different_platform_app_raises_one_alert() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    harness.schema.insert_app("com.example.puzzle", "android").await;
    let racer = harness.schema.insert_app("com.example.racer", "android").await;
    harness
        .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", None))
        .await
        .unwrap();
    assert_eq!(harness.app_of("9900000012001").await, None);

    sqlx::query("UPDATE campaigns SET app_id = $1, app_mapping_source = 'manual' WHERE external_id = '9900000012001'")
        .bind(racer)
        .execute(&harness.schema.pool)
        .await
        .unwrap();
    for _ in 0..2 {
        harness
            .ingest("meta", "act_9900000011001", &meta_payload("Puzzle", Some(PLAY_URL)))
            .await
            .unwrap();
    }
    assert_eq!(
        harness.app_of("9900000012001").await,
        Some(racer),
        "the admin's App is kept"
    );
    let source: String =
        sqlx::query_scalar("SELECT app_mapping_source FROM campaigns WHERE external_id = '9900000012001'")
            .fetch_one(&harness.schema.pool)
            .await
            .unwrap();
    assert_eq!(source, "manual");
    assert_eq!(
        harness.open_alerts("app_mapping_conflict").await,
        1,
        "one open alert however often it repeats"
    );
    let campaign: sqlx::types::Uuid =
        sqlx::query_scalar("SELECT id FROM campaigns WHERE external_id = '9900000012001'")
            .fetch_one(&harness.schema.pool)
            .await
            .unwrap();
    let reference: Value = sqlx::query_scalar("SELECT ref FROM data_health_alerts WHERE kind = 'app_mapping_conflict'")
        .fetch_one(&harness.schema.pool)
        .await
        .unwrap();
    assert_eq!(reference, json!({"campaign_id": campaign.to_string()}));
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn google_app_campaign_maps_by_package_and_takes_the_video_asset_of_each_ad() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let android = harness.schema.insert_app("com.example.puzzle", "android").await;
    harness.schema.insert_app("com.example.puzzle", "ios").await;
    let payload = json!({
        "campaigns": {"results": [{"campaign": {
            "id": "9900000022001", "name": "App campaign", "status": "ENABLED",
            "appCampaignSetting": {"appId": "com.example.puzzle", "appStore": "GOOGLE_APP_STORE"}
        }}]},
        "ads": {"results": [{
            "campaign": {"id": "9900000022001"},
            "adGroupAd": {"status": "ENABLED", "ad": {"id": "9900000023001"}}
        }]},
        "assets": {"results": [
            {"adGroupAd": {"ad": {"id": "9900000023001"}}, "asset": {"id": "9900000032001", "type": "IMAGE",
                "imageAsset": {"fullSize": {"url": "https://cdn.example.test/i.jpg"}}}},
            {"adGroupAd": {"ad": {"id": "9900000023001"}}, "asset": {"id": "9900000033001", "type": "YOUTUBE_VIDEO",
                "youtubeVideoAsset": {"youtubeVideoId": "yt00000001"}}}
        ]}
    });
    harness.ingest("google", "9900000002", &payload).await.unwrap();
    assert_eq!(harness.app_of("9900000022001").await, Some(android));
    let row = sqlx::query(
        "SELECT m.external_ref, m.kind, m.thumbnail_url FROM ads a JOIN platform_media m ON m.id = a.platform_media_id",
    )
    .fetch_one(&harness.schema.pool)
    .await
    .unwrap();
    assert_eq!(row.get::<String, _>("external_ref"), "9900000033001");
    assert_eq!(row.get::<String, _>("kind"), "video");
    assert_eq!(
        row.get::<Option<String>, _>("thumbnail_url").as_deref(),
        Some("https://img.youtube.com/vi/yt00000001/hqdefault.jpg")
    );
    assert_eq!(
        harness.schema.count("platform_media").await,
        1,
        "only the chosen asset is a Platform Media"
    );
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn tiktok_campaign_with_an_unknown_app_id_stays_unmapped_for_the_data_health_alert() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    harness.schema.insert_app("com.example.puzzle", "android").await;
    let payload = json!({
        "campaigns": {"data": {"list": [
            {"campaign_id": "9900000112001", "campaign_name": "TT 1", "operation_status": "ENABLE",
             "app_id": "9900000115001"},
            {"campaign_id": "9900000112002", "campaign_name": "TT 2", "operation_status": "ENABLE"}
        ]}},
        "ads": {"data": {"list": [
            {"ad_id": "9900000113001", "ad_name": "Ad", "campaign_id": "9900000112001", "operation_status": "ENABLE",
             "video_id": "9900000116001", "video_cover_url": "https://cdn.example.test/c.jpg"}
        ]}}
    });
    harness.ingest("tiktok", "9900000111001", &payload).await.unwrap();
    assert_eq!(harness.schema.count("campaigns").await, 2);
    assert_eq!(harness.app_of("9900000112001").await, None);
    assert_eq!(harness.app_of("9900000112002").await, None);
    let unmapped: i64 = sqlx::query_scalar("SELECT count(*) FROM campaigns WHERE app_id IS NULL")
        .fetch_one(&harness.schema.pool)
        .await
        .unwrap();
    assert_eq!(unmapped, 2);
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn a_stored_tiktok_campaign_takes_the_app_its_ad_groups_link_to() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let puzzle = harness.schema.insert_app("com.example.puzzle", "android").await;
    let mut campaign = json!({"campaign_id": "9900000112001", "campaign_name": "TT 1", "operation_status": "ENABLE"});
    let part = |campaign: &Value| json!({"advertiser_id": "9900000111001", "campaigns": [campaign]});
    harness
        .ingest("tiktok", "9900000111001", &part(&campaign))
        .await
        .unwrap();
    assert_eq!(harness.app_of("9900000112001").await, None);

    campaign["ad_group_apps"] = json!([{"app_id": "9900000115001",
        "app_download_url": "https://play.google.com/store/apps/details?id=com.example.puzzle&pli=1"}]);
    harness
        .ingest("tiktok", "9900000111001", &part(&campaign))
        .await
        .unwrap();
    assert_eq!(harness.app_of("9900000112001").await, Some(puzzle));
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn an_ad_of_a_campaign_the_payload_does_not_list_gets_a_placeholder_campaign_and_the_batch_is_stored() {
    // Meta's /campaigns leaves out some Campaigns whose Ads /ads still lists (archived, deleted or with issues).
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let payload = json!({
        "campaigns": [{"id": "9900000012001", "name": "C", "effective_status": "ACTIVE"}],
        "ads": [
            {"id": "9900000013001", "name": "Listed", "effective_status": "ACTIVE", "campaign_id": "9900000012001"},
            {"id": "9900000013002", "name": "Hidden", "effective_status": "ARCHIVED", "campaign_id": "9900000012999"}
        ]
    });
    harness.ingest("meta", "act_9900000011001", &payload).await.unwrap();

    let placeholder: (String, String, Option<sqlx::types::Uuid>) =
        sqlx::query_as("SELECT name, status, app_id FROM campaigns WHERE external_id = '9900000012999'")
            .fetch_one(&harness.schema.pool)
            .await
            .unwrap();
    assert_eq!(placeholder, ("9900000012999".to_owned(), "unknown".to_owned(), None));
    assert_eq!(harness.schema.count("campaigns").await, 2);
    assert_eq!(harness.schema.count("ads").await, 2);
    let alerts: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM data_health_alerts a JOIN campaigns c ON a.ref->>'campaign_id' = c.id::text \
         WHERE a.kind = 'unmapped_campaign' AND c.external_id = '9900000012999'",
    )
    .fetch_one(&harness.schema.pool)
    .await
    .unwrap();
    assert_eq!(alerts, 1);
    harness.schema.drop_schema().await;
}

#[tokio::test]
async fn the_store_reports_what_it_changed() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    harness.schema.insert_app("com.example.puzzle", "android").await;
    let store = PgStructureStore::new(harness.schema.pool.clone(), harness.events.clone());
    let account: sqlx::types::Uuid = sqlx::query_scalar("SELECT id FROM ad_accounts WHERE platform_code = 'meta'")
        .fetch_one(&harness.schema.pool)
        .await
        .unwrap();

    let bytes = serde_json::to_vec(&meta_payload("Puzzle", Some(PLAY_URL))).unwrap();
    let message = message_for_payload("meta", "act_9900000011001", "structure", "2026-12-12", false, &bytes);
    harness
        .objects
        .objects
        .lock()
        .unwrap()
        .insert(message.r2_key.to_string(), compress(&bytes));
    let batch = harness
        .pipeline
        .process(&serde_json::to_string(&message).unwrap())
        .await
        .unwrap();
    let fact = structure_fact(&batch);
    let first = store.apply(account, &fact).await.unwrap();
    assert_eq!(
        (first.campaigns_written, first.ads_written, first.media_written),
        (2, 3, 2)
    );
    assert!(first.app_changes.is_empty(), "a new Campaign is not a change of App");
    let second = store.apply(account, &fact).await.unwrap();
    assert_eq!(second, StructureReport::default());
    assert!(harness.mapping_events().is_empty());
    harness.schema.drop_schema().await;
}

// Two workers may store two payloads of one Ad Account at once, each listing the same rows in the order the platform
// gave them. Rows locked in payload order deadlock as soon as the two orders differ.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn payloads_of_one_account_in_opposite_orders_are_stored_at_once_without_a_deadlock() {
    let Some(url) = database_url() else { return };
    let harness = Harness::new(&url).await;
    let store = PgStructureStore::new(harness.schema.pool.clone(), harness.events.clone());
    let account: sqlx::types::Uuid = sqlx::query_scalar("SELECT id FROM ad_accounts WHERE platform_code = 'meta'")
        .fetch_one(&harness.schema.pool)
        .await
        .unwrap();

    for round in 0..5 {
        let forward = numbered_structure(round, 3_000);
        let mut backward = forward.clone();
        backward.structure.campaigns.reverse();
        backward.structure.ads.reverse();
        backward.structure.media.reverse();
        let (first, second) = tokio::join!(store.apply(account, &forward), store.apply(account, &backward));
        first.unwrap_or_else(|err| panic!("round {round}, forward: {err}"));
        second.unwrap_or_else(|err| panic!("round {round}, backward: {err}"));
    }
    for table in ["campaigns", "ads", "platform_media"] {
        assert_eq!(harness.schema.count(table).await, 3_000, "{table}");
    }
    harness.schema.drop_schema().await;
}

// Every round renames every row, so each payload has to lock all of them.
fn numbered_structure(round: usize, rows: usize) -> StructureFact {
    let mut structure = SourceStructure::default();
    for number in 0..rows {
        let id = format!("{number:06}");
        structure.campaigns.push(SourceCampaign {
            external_id: id.clone(),
            name: format!("Campaign {round}"),
            status: "ACTIVE".to_owned(),
            attribution_window: None,
            app: None,
        });
        structure.ads.push(SourceAd {
            external_id: id.clone(),
            campaign_external_id: id.clone(),
            name: format!("Ad {round}"),
            status: "ACTIVE".to_owned(),
            media_ref: Some(id.clone()),
            preview_url: None,
        });
        structure.media.push(SourceMedia {
            external_ref: id,
            kind: MediaKind::Video,
            thumbnail_url: Some(format!("https://cdn.example.test/{round}.jpg")),
        });
    }
    StructureFact {
        platform_code: "meta".to_owned(),
        structure,
    }
}
