// p95 of the Cost Export on 13 months of rollup rows (spec 10.2: under 50 ms). The router is called in process against
// a real Postgres, so the figure covers authentication, the queries and the JSON build, not the network. The budget is
// enforced on an optimized build (cargo test --release); a debug build only reports the figures, because unoptimized
// decimal and JSON code is several times slower than the service that ships.

mod export_support;
mod writer_support;

use std::sync::Arc;
use std::time::{Duration, Instant};

use data_core::http::export::{self, MemoryCache, NoCache};
use export_support::*;
use writer_support::*;

const SAMPLES: usize = if cfg!(debug_assertions) { 20 } else { 200 };
const BUDGET: Duration = Duration::from_millis(50);

async fn seed_thirteen_months(db: &TestDb) {
    sqlx::query(
        "INSERT INTO apps (bundle_id, os, name, monetization) \
         SELECT 'com.noise' || n, os, 'Noise', 'iaa' FROM generate_series(1, 4) n, (VALUES ('android'), ('ios')) o(os)",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO agg_app_hourly_spend (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd, \
         fx_provisional, impressions, link_clicks) \
         SELECT d::date, h, a.id, a.os, p.code, (random() * 100)::numeric(24, 6), d::date >= date '2026-12-10', \
         1000, 50 \
         FROM apps a, ad_platforms p, generate_series(date '2026-12-12' - 394, date '2026-12-12', interval '1 day') d, \
              generate_series(0, 23) h",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider) \
         SELECT d::date, 'USD', 'VND', 25000 + (random() * 500)::numeric(10, 2), 'test' \
         FROM generate_series(date '2026-12-12' - 394, date '2026-12-12', interval '1 day') d",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    sqlx::query("ANALYZE").execute(&db.pool).await.unwrap();
}

async fn p95(router: &axum::Router, query: &str, key: &str, expect_cache: Option<&str>) -> (Duration, Duration) {
    let mut taken = Vec::with_capacity(SAMPLES);
    for _ in 0..SAMPLES {
        let started = Instant::now();
        let reply = get(router, query, Some(key)).await;
        taken.push(started.elapsed());
        assert_eq!(reply.status, 200);
        if let Some(expected) = expect_cache {
            assert_eq!(reply.cache.as_deref(), Some(expected));
        }
    }
    taken.sort();
    (taken[SAMPLES / 2], taken[SAMPLES * 95 / 100])
}

#[tokio::test]
async fn p95_stays_under_fifty_milliseconds_on_thirteen_months_of_rollup() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    seed_thirteen_months(&seed.db).await;
    let key = seed.key.as_str();
    let widest = "app_id=com.lutech.export&from=2026-09-11&to=2026-12-11";
    let uncached = export::router(state(&seed.db, Arc::new(NoCache)));
    let cached = export::router(state(&seed.db, Arc::new(MemoryCache::default())));

    let scenarios = [
        (
            "hourly 92 days USD, no cache",
            &uncached,
            format!("{widest}&granularity=hourly"),
            None,
        ),
        (
            "hourly 92 days VND, no cache",
            &uncached,
            format!("{widest}&granularity=hourly&currency=VND"),
            None,
        ),
        (
            "daily 92 days VND, no cache",
            &uncached,
            format!("{widest}&currency=VND"),
            None,
        ),
        (
            "daily 92 days VND, cache hit",
            &cached,
            format!("{widest}&currency=VND"),
            Some("HIT"),
        ),
    ];
    get(&cached, &scenarios[3].2, Some(key)).await;
    let mut worst = Duration::ZERO;
    for (name, router, query, expect_cache) in &scenarios {
        let (median, high) = p95(router, query, key, *expect_cache).await;
        eprintln!("export p50 {median:?} p95 {high:?}  {name}");
        worst = worst.max(high);
    }
    seed.db.drop_database().await;
    if cfg!(debug_assertions) {
        eprintln!("debug build: the {BUDGET:?} budget is not enforced, run with --release");
    } else {
        assert!(worst < BUDGET, "worst p95 {worst:?} is over {BUDGET:?}");
    }
}
