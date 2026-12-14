// The rollup against real Redis and Postgres: the cache generation counter, and the runtime that reads the events
// stream and runs the incremental pass on its own.

mod rollup_support;
mod writer_support;

use std::sync::Arc;
use std::time::{Duration, Instant};

use data_core::rollup::cache::{CostExportCache, RedisCostExportCache, generation_key};
use data_core::rollup::{RollupRuntime, RollupRuntimeConfig};
use redis::AsyncCommands;
use rollup_support::*;
use writer_support::*;

const STORE_ID: &str = "com.example.puzzle";

async fn redis_connection(url: &str) -> redis::aio::ConnectionManager {
    redis::Client::open(url)
        .unwrap()
        .get_connection_manager()
        .await
        .unwrap()
}

#[tokio::test]
async fn invalidation_moves_the_generation_counter_and_gives_it_a_ttl() {
    let Some(url) = redis_url() else { return };
    let cache = RedisCostExportCache::connect(&url).await.unwrap();
    let store_id = unique("com.test.cache");
    let other = unique("com.test.other");
    let mut connection = redis_connection(&url).await;

    cache.invalidate(&[]).await.unwrap();
    cache.invalidate(std::slice::from_ref(&store_id)).await.unwrap();
    cache.invalidate(&[store_id.clone(), other.clone()]).await.unwrap();

    let key = generation_key(&store_id);
    assert_eq!(
        connection.get::<_, Option<String>>(&key).await.unwrap().as_deref(),
        Some("2")
    );
    assert_eq!(
        connection
            .get::<_, Option<String>>(generation_key(&other))
            .await
            .unwrap()
            .as_deref(),
        Some("1")
    );
    let ttl: i64 = connection.ttl(&key).await.unwrap();
    assert!(
        (1..=86_400).contains(&ttl),
        "a counter that outlives every cached response: {ttl}"
    );
    let _: () = connection.del(&[key, generation_key(&other)]).await.unwrap();
}

fn database_url_of(base: &str, database: &str) -> String {
    let (location, query) = base
        .split_once('?')
        .map_or((base, ""), |(location, query)| (location, query));
    let (server, _) = location.rsplit_once('/').unwrap();
    if query.is_empty() {
        format!("{server}/{database}")
    } else {
        format!("{server}/{database}?{query}")
    }
}

async fn eventually<F, Fut>(what: &str, mut check: F)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let deadline = Instant::now() + Duration::from_secs(20);
    while Instant::now() < deadline {
        if check().await {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("timed out waiting for {what}");
}

#[tokio::test]
async fn the_runtime_applies_events_from_the_stream_and_rolls_up_new_facts_by_itself() {
    let (Some(database), Some(redis)) = (database_url(), redis_url()) else {
        return;
    };
    let db = TestDb::create(&database, 4).await;
    let account = db.seed_account("meta", "act_vnd", "VND", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app(STORE_ID, "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let writer = writer_at(&db, NOW);
    writer
        .write_batch(
            &batch(
                &account,
                "p1",
                "2026-12-13T09:50:00+07:00",
                vec![provisional(priced(
                    "ad-1",
                    "camp-1",
                    "2026-12-12",
                    10,
                    "VND",
                    "1270000",
                    "25400",
                ))],
            ),
            None,
        )
        .await
        .unwrap();

    let database_name: String = sqlx::query_scalar("SELECT current_database()")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    let stream = unique("events-test");
    let config = RollupRuntimeConfig::from_lookup(|name| match name {
        "DATABASE_URL" => Some(database_url_of(&database, &database_name)),
        "REDIS_URL" => Some(redis.clone()),
        "ROLLUP_EVENTS_STREAM" => Some(stream.clone()),
        "ROLLUP_DEAD_LETTER_STREAM" => Some(format!("{stream}.dead")),
        "ROLLUP_BLOCK_MS" => Some("100".to_owned()),
        "ROLLUP_REFRESH_SECONDS" => Some("1".to_owned()),
        _ => None,
    })
    .unwrap();
    let runtime = Arc::new(RollupRuntime::connect(&config).await.unwrap());
    let (stop, shutdown) = tokio::sync::watch::channel(false);
    let running = tokio::spawn({
        let runtime = runtime.clone();
        async move { runtime.run(shutdown).await }
    });

    eventually("the first incremental pass", || async { !hourly(&db).await.is_empty() }).await;
    assert_eq!(
        hourly(&db).await[0].spend_usd,
        dec("50"),
        "priced at the provisional 25400"
    );
    seed_fx(&db, "2026-12-12", "VND", "25420", false).await;

    let mut connection = redis_connection(&redis).await;
    let event = serde_json::to_string(&fx_updated("2026-12-12", "VND", "25420", "vietcombank")).unwrap();
    let _: String = connection
        .xadd(&stream, "*", &[("payload", event.as_str())])
        .await
        .unwrap();
    eventually("the fx.updated event", || async {
        hourly(&db).await[0].spend_usd == dec("49.9607")
    })
    .await;

    writer
        .write_batch(
            &batch(
                &account,
                "p2",
                "2026-12-13T09:55:00+07:00",
                vec![priced("ad-1", "camp-1", "2026-12-12", 11, "VND", "508000", "25420")],
            ),
            None,
        )
        .await
        .unwrap();
    eventually("the next incremental pass", || async { hourly(&db).await.len() == 2 }).await;

    let generation: Option<String> = connection.get(generation_key(STORE_ID)).await.unwrap();
    assert!(
        generation.is_some(),
        "the Cost Export cache of the app was cleared in Redis"
    );
    stop.send(true).unwrap();
    tokio::time::timeout(Duration::from_secs(10), running)
        .await
        .unwrap()
        .unwrap();
    let _: () = connection
        .del(&[generation_key(STORE_ID), stream.clone()])
        .await
        .unwrap();
    db.drop_database().await;
}
