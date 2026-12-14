// The Cost Export cache against real Redis and Postgres, wired to the real rollup: a 15 minute entry per request, keyed
// by the per-Store ID generation the rollup bumps after it commits, so an entry is dropped only once the new numbers can
// be read, and a change to another App leaves it alone.

mod export_support;
mod rollup_support;
mod writer_support;

use std::sync::Arc;

use data_core::http::export::{self, MemoryCache, RedisCache};
use data_core::rollup::Rollup;
use data_core::rollup::cache::{CostExportCache, RedisCostExportCache, generation_key};
use export_support::*;
use redis::AsyncCommands;
use rollup_support::*;
use writer_support::*;

const STORE_ID: &str = "com.lutech.export";
const QUERY: &str = "app_id=com.lutech.export&from=2026-12-01&to=2026-12-12";
const FETCHED: &str = "2026-12-13T09:50:00+07:00";

fn vnd(ad: &str, hour: u8, spend: &str) -> data_core::ingest::rows::DeliveryFact {
    priced(ad, "camp-1", "2026-12-12", hour, "VND", spend, "25400")
}

#[tokio::test]
async fn entries_live_fifteen_minutes_and_drop_only_after_the_rollup_commits_a_change_of_their_store_id() {
    let (Some(url), Some(redis_url)) = (database_url(), redis_url()) else {
        return;
    };
    let seed = seed(&url).await;
    let db = &seed.db;
    let account = db.seed_account("meta", &unique("act"), "VND", "Asia/Ho_Chi_Minh").await;
    db.seed_campaign(&account, "camp-1", Some(seed.android)).await;
    let writer = writer_at(db, NOW);
    writer
        .write_batch(&batch(&account, "p1", FETCHED, vec![vnd("ad-1", 10, "2540000")]), None)
        .await
        .unwrap();
    let invalidator: Arc<dyn CostExportCache> = Arc::new(RedisCostExportCache::connect(&redis_url).await.unwrap());
    let rollup = Rollup::new(db.pool.clone(), Arc::clone(&invalidator));
    rollup.refresh_changed().await.unwrap();

    let client = redis::Client::open(redis_url.as_str()).unwrap();
    let mut connection = client.get_connection_manager().await.unwrap();
    let prefix = unique("export_cache_it");
    let cache = RedisCache::new(client.get_connection_manager().await.unwrap(), &prefix);
    let router = export::router(state(db, Arc::new(cache.clone())));
    let key = Some(seed.key.as_str());
    let generation = || async {
        let mut connection = client.get_connection_manager().await.unwrap();
        let value: Option<u64> = connection.get(generation_key(STORE_ID)).await.unwrap();
        value.unwrap_or(0)
    };

    let first = get(&router, QUERY, key).await;
    assert_eq!((first.status, first.cache.as_deref()), (200, Some("MISS")));
    assert_eq!(first.body["total"], "100.0000");
    assert_eq!(get(&router, QUERY, key).await.cache.as_deref(), Some("HIT"));
    let unauthorized = get(&router, QUERY, Some("aik_test.wrong")).await;
    assert_eq!(
        unauthorized.status, 401,
        "a cached entry is never served without a valid key"
    );
    let other_range = get(&router, "app_id=com.lutech.export&from=2026-12-01&to=2026-12-11", key).await;
    assert_eq!(other_range.cache.as_deref(), Some("MISS"));
    let stored: Vec<String> = connection
        .keys(format!("{prefix}:{STORE_ID}:{}:*", generation().await))
        .await
        .unwrap();
    assert_eq!(stored.len(), 2);
    for name in &stored {
        let ttl: i64 = connection.ttl(name).await.unwrap();
        assert!((1..=900).contains(&ttl), "ttl {ttl}");
    }

    invalidator.invalidate(&["com.lutech.other".to_owned()]).await.unwrap();
    assert_eq!(
        get(&router, QUERY, key).await.cache.as_deref(),
        Some("HIT"),
        "a change to another App keeps the entry"
    );

    writer
        .write_batch(&batch(&account, "p2", FETCHED, vec![vnd("ad-1", 10, "5080000")]), None)
        .await
        .unwrap();
    let before_commit = get(&router, QUERY, key).await;
    assert_eq!(
        (before_commit.cache.as_deref(), &before_commit.body["total"]),
        (Some("HIT"), &first.body["total"]),
        "until the rollup commits, the rollup rows and the entry agree"
    );
    rollup.refresh_changed().await.unwrap();
    let revised = get(&router, QUERY, key).await;
    assert_eq!(
        revised.cache.as_deref(),
        Some("MISS"),
        "the rollup commit dropped the entry"
    );
    assert_eq!(revised.body["total"], "200.0000");

    seed_fx(db, "2026-12-12", "VND", "25000", false).await;
    rollup
        .handle_event(&fx_updated("2026-12-12", "VND", "25000", "vietcombank"))
        .await
        .unwrap();
    let repriced = get(&router, QUERY, key).await;
    assert_eq!(
        repriced.cache.as_deref(),
        Some("MISS"),
        "fx.updated dropped the entry once applied"
    );
    assert_eq!(repriced.body["total"], "203.2000");
    assert_eq!(get(&router, QUERY, key).await.cache.as_deref(), Some("HIT"));

    let leftovers: Vec<String> = connection.keys(format!("{prefix}:*")).await.unwrap();
    for name in leftovers {
        let _: () = connection.del(name).await.unwrap();
    }
    seed.db.drop_database().await;
}

#[tokio::test]
async fn a_vnd_entry_of_a_usd_only_app_is_dropped_when_an_official_rate_or_an_override_lands() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    spend(db, seed.android, "android", "2026-12-12", 10, "meta", "100").await;
    rate(db, "2026-12-11", "25000", "USD", "VND", false).await;
    let router = export::router(state(db, Arc::new(MemoryCache::default())));
    let key = Some(seed.key.as_str());
    let query = format!("{QUERY}&currency=VND");
    let shown = |reply: &Reply| {
        let row = &reply.body["rows"][0];
        (
            reply.cache.clone(),
            reply.body["total"].as_str().unwrap().to_owned(),
            row["fx_rate"].as_str().unwrap().to_owned(),
            row["fx_provisional"].as_bool().unwrap(),
        )
    };
    let row = |cache: &str, total: &str, fx_rate: &str, provisional: bool| {
        (
            Some(cache.to_owned()),
            total.to_owned(),
            fx_rate.to_owned(),
            provisional,
        )
    };

    let borrowed = get(&router, &query, key).await;
    assert_eq!(shown(&borrowed), row("MISS", "2500000.0000", "25000.0000", true));
    assert_eq!(
        shown(&get(&router, &query, key).await),
        row("HIT", "2500000.0000", "25000.0000", true)
    );

    rate(db, "2026-12-12", "25400", "USD", "VND", false).await;
    let official = get(&router, &query, key).await;
    assert_eq!(shown(&official), row("MISS", "2540000.0000", "25400.0000", false));
    assert_eq!(get(&router, &query, key).await.cache.as_deref(), Some("HIT"));

    rate(db, "2026-12-12", "25500", "USD", "VND", true).await;
    let overridden = get(&router, &query, key).await;
    assert_eq!(shown(&overridden), row("MISS", "2550000.0000", "25500.0000", false));
    assert_eq!(get(&router, &query, key).await.cache.as_deref(), Some("HIT"));

    let usd = get(&router, QUERY, key).await;
    assert_eq!(usd.cache.as_deref(), Some("MISS"));
    rate(db, "2026-12-11", "25600", "USD", "VND", true).await;
    assert_eq!(
        get(&router, QUERY, key).await.cache.as_deref(),
        Some("HIT"),
        "a USD export does not depend on the VND rates"
    );
    seed.db.drop_database().await;
}
