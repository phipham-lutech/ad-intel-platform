// The Cost Export cache against real Redis and Postgres: a 15 minute entry per request, dropped by spend.revised,
// fx.updated, anomaly.released and mapping.changed, kept through a cohort batch.

mod export_support;
mod writer_support;

use std::sync::Arc;
use std::time::Duration;

use data_core::http::export::{self, ExportCache, RedisCache, run_invalidation_listener};
use export_support::*;
use redis::AsyncCommands;
use redis::aio::ConnectionManager;
use writer_support::*;

const QUERY: &str = "app_id=com.lutech.export&from=2026-12-01&to=2026-12-12";
const ID: &str = "0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c6d";

fn event(kind: &str) -> String {
    let at = r#""schema_version":1,"event_id":"0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c6d","occurred_at":"2026-12-13T03:10:00+07:00""#;
    let body = match kind {
        "cohort.batch.completed" => format!(
            r#""batch":"cohort_maturity","install_dates":{{"from":"2026-10-14","to":"2026-12-05"}},"app_ids":["{ID}"]"#
        ),
        "fx.updated" => r#""rate_date":"2026-12-12","source_currency":"VND","target_currency":"USD","rate":"25420.0000","provider":"vietcombank","provisional":false,"replaced_provisional":true"#.to_owned(),
        "spend.revised" => format!(
            r#""reporting_date":"2026-12-08","ad_account_id":"{ID}","platform_code":"meta","old_spend_usd":"1.0000","new_spend_usd":"2.0000","app_ids":["{ID}"]"#
        ),
        "mapping.changed" => format!(r#""campaign_id":"{ID}","previous_app_id":null,"app_id":"{ID}","app_mapping_source":"manual""#),
        "anomaly.released" => format!(
            r#""hold_id":"{ID}","platform_code":"meta","ad_account_id":"{ID}","reporting_date":"2026-12-12","reporting_hour":9,"kind":"delivery","rule":"SPEND_SPIKE","released_by":"{ID}""#
        ),
        other => panic!("{other}"),
    };
    format!(r#"{{{at},"type":"{kind}",{body}}}"#)
}

async fn publish(connection: &mut ConnectionManager, stream: &str, kind: &str) {
    let _: String = redis::cmd("XADD")
        .arg(stream)
        .arg("*")
        .arg("payload")
        .arg(event(kind))
        .query_async(connection)
        .await
        .unwrap();
}

async fn wait_for_generation(cache: &RedisCache, expected: u64) {
    for _ in 0..200 {
        if cache.generation().await == Some(expected) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(
        cache.generation().await,
        Some(expected),
        "listener did not reach the expected generation"
    );
}

#[tokio::test]
async fn caches_for_fifteen_minutes_and_drops_on_the_four_change_events() {
    let (Some(url), Some(redis_url)) = (database_url(), redis_url()) else {
        return;
    };
    let seed = seed(&url).await;
    let db = &seed.db;
    spend(db, seed.android, "android", "2026-12-01", 3, "meta", "10").await;
    let prefix = unique("export_cache_it");
    let stream = unique("events_it");
    let client = redis::Client::open(redis_url.as_str()).unwrap();
    let mut publisher = client.get_connection_manager().await.unwrap();
    let cache = RedisCache::new(client.get_connection_manager().await.unwrap(), &prefix);
    let listener_connection = client.get_connection_manager().await.unwrap();
    let shared: Arc<dyn ExportCache> = Arc::new(cache.clone());
    let listener = tokio::spawn({
        let stream = stream.clone();
        async move {
            run_invalidation_listener(
                listener_connection,
                shared,
                &stream,
                "it-consumer",
                Duration::from_millis(100),
            )
            .await
        }
    });
    tokio::time::sleep(Duration::from_millis(300)).await;
    let router = export::router(state(db, Arc::new(cache.clone())));
    let key = Some(seed.key.as_str());

    let first = get(&router, QUERY, key).await;
    assert_eq!((first.status, first.cache.as_deref()), (200, Some("MISS")));
    assert_eq!(first.body["total"], "10.0000");
    spend(db, seed.android, "android", "2026-12-01", 3, "meta", "20").await;
    let second = get(&router, QUERY, key).await;
    assert_eq!(second.cache.as_deref(), Some("HIT"));
    assert_eq!(
        second.body, first.body,
        "served from cache, not from the changed rollup"
    );
    let unauthorized = get(&router, QUERY, Some("aik_test.wrong")).await;
    assert_eq!(
        unauthorized.status, 401,
        "a cached entry is never served without a valid key"
    );
    let other_range = get(&router, "app_id=com.lutech.export&from=2026-12-01&to=2026-12-11", key).await;
    assert_eq!(other_range.cache.as_deref(), Some("MISS"));

    let mut entry_ttl = 0;
    let mut connection = client.get_connection_manager().await.unwrap();
    let keys: Vec<String> = connection.keys(format!("{prefix}:0:*")).await.unwrap();
    assert_eq!(keys.len(), 2);
    for name in &keys {
        entry_ttl = connection.ttl(name).await.unwrap();
        assert!((1..=900).contains(&entry_ttl), "ttl {entry_ttl}");
    }
    assert!(entry_ttl > 0);

    publish(&mut publisher, &stream, "cohort.batch.completed").await;
    publish(&mut publisher, &stream, "spend.revised").await;
    wait_for_generation(&cache, 1).await;
    let refreshed = get(&router, QUERY, key).await;
    assert_eq!(
        refreshed.cache.as_deref(),
        Some("MISS"),
        "spend.revised dropped the entry"
    );
    assert_eq!(
        refreshed.body["total"], "20.0000",
        "a cohort batch alone changes nothing: exactly one bump so far"
    );

    for (offset, kind) in ["fx.updated", "anomaly.released", "mapping.changed"]
        .into_iter()
        .enumerate()
    {
        assert_eq!(get(&router, QUERY, key).await.cache.as_deref(), Some("HIT"), "{kind}");
        publish(&mut publisher, &stream, kind).await;
        wait_for_generation(&cache, 2 + offset as u64).await;
        assert_eq!(get(&router, QUERY, key).await.cache.as_deref(), Some("MISS"), "{kind}");
    }

    listener.abort();
    let _: () = connection.del(&stream).await.unwrap();
    let leftovers: Vec<String> = connection.keys(format!("{prefix}:*")).await.unwrap();
    for name in leftovers {
        let _: () = connection.del(name).await.unwrap();
    }
    seed.db.drop_database().await;
}
