// p95 of the Cost Export over a seeded window (spec 10.2 target: under 50 ms). The router is called in process against a
// real Postgres, so the figure covers authentication, the queries and the JSON build, not the network. This runs on a
// small dataset (60 days, three campaigns); it is not the 13 month production volume and does not replace EXPLAIN on
// real data. The budget is enforced only on an optimized build (cargo test --release).

mod export_support;
mod writer_support;

use std::time::{Duration, Instant};

use chrono::{Days, NaiveDate};
use export_support::*;
use writer_support::*;

const SAMPLES: usize = if cfg!(debug_assertions) { 20 } else { 200 };
const BUDGET: Duration = Duration::from_millis(50);

#[tokio::test]
async fn p95_of_the_cost_export_is_reported_and_budgeted_in_release() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let start = NaiveDate::from_ymd_opt(2026, 10, 1).unwrap();
    for offset in 0..60 {
        let day = (start + Days::new(offset)).format("%Y-%m-%d").to_string();
        for (campaign, platform, currency) in [
            (seed.meta_a, "meta", "USD"),
            (seed.meta_b, "meta", "USD"),
            (seed.tiktok_a, "tiktok", "VND"),
        ] {
            insert_fact(
                &seed.db,
                Fact {
                    campaign,
                    app: Some(seed.app),
                    platform,
                    day: &day,
                    hour: 9,
                    spend: "12.5",
                    currency,
                },
            )
            .await;
        }
    }

    let app = router(&seed.db);
    let query = format!("store_id={STORE}&platform=meta,tiktok&from=2026-10-01&to=2026-11-30");
    let mut times = Vec::with_capacity(SAMPLES);
    for _ in 0..SAMPLES {
        let started = Instant::now();
        let reply = send(&app, get(&query, API_KEY, SECRET, now(), ALLOWED_IP)).await;
        times.push(started.elapsed());
        assert_eq!(reply.status, 200);
    }
    times.sort();
    let p95 = times[(SAMPLES * 95 / 100).min(SAMPLES - 1)];
    println!("cost export p95 over {SAMPLES} samples: {p95:?} (budget {BUDGET:?})");
    if !cfg!(debug_assertions) {
        assert!(p95 < BUDGET, "p95 {p95:?} exceeds {BUDGET:?}");
    }
    drop(app);
    seed.db.drop_database().await;
}
