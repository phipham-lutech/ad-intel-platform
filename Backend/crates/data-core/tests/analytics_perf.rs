// Performance of the Campaign list (CORE-007 acceptance): p95 below 300 ms for 4,500 Campaigns over the sample data.
// The sample is 30 Apps with 150 Campaigns each, 30 days of rollup rows and Cohort rows per Campaign, and an
// Evaluation per Campaign. The table also prints the timings of the other sorts and of the other lists so a regression
// shows in the log (run with --nocapture, and with --release for the 300 ms budget).

mod analytics_support;
mod writer_support;

use std::time::{Duration, Instant};

use analytics_support::*;
use serde_json::{Value, json};

const APPS: usize = 30;
const CAMPAIGNS: usize = 4_500;
const DAYS: i64 = 30;
const RUNS: usize = 40;
// The acceptance budget applies to the release binary that production runs. A debug build runs the same code several
// times slower, so there the test only guards against an order of magnitude regression; run it with `--release` to
// check the real budget.
const BUDGET: Duration = if cfg!(debug_assertions) {
    Duration::from_millis(1_500)
} else {
    Duration::from_millis(300)
};

fn app_id(n: usize) -> String {
    format!("00000000-0000-4000-9000-{n:012}")
}

async fn seed_sample(pool: &sqlx::PgPool) {
    run(
        pool,
        &format!(
            "SELECT ensure_fact_partitions('2026-11-01', '2026-12-31'); \
             INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone) VALUES \
               ('00000000-0000-4000-8000-000000000a01', 'meta', 'act_1', 'Meta', 'USD', 'Asia/Ho_Chi_Minh'), \
               ('00000000-0000-4000-8000-000000000a02', 'tiktok', 'adv_1', 'TikTok', 'USD', 'Asia/Ho_Chi_Minh'); \
             INSERT INTO apps (id, bundle_id, os, name, monetization) \
               SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, 'com.sample.app' || n, \
                      CASE WHEN n % 2 = 0 THEN 'android' ELSE 'ios' END, 'App ' || n, 'iaa' \
               FROM generate_series(1, {APPS}) AS n; \
             INSERT INTO formula_versions (id, app_id, os, weights, thresholds) \
               SELECT ('00000000-0000-4000-a000-' || lpad(a.n::text, 12, '0'))::uuid, \
                      ('00000000-0000-4000-9000-' || lpad(a.n::text, 12, '0'))::uuid, \
                      CASE WHEN a.n % 2 = 0 THEN 'android' ELSE 'ios' END, \
                      '{{\"rev\": 0.35, \"acq\": 0.20, \"conv\": 0.15, \"ret\": 0.10, \"stab\": 0.10, \
                        \"trust\": 0.10}}', '{{}}' \
               FROM generate_series(1, {APPS}) AS a (n); \
             INSERT INTO campaigns (id, platform_code, ad_account_id, external_id, app_id, name, status) \
               SELECT ('00000000-0000-4000-b000-' || lpad(n::text, 12, '0'))::uuid, \
                      CASE WHEN n % 3 = 0 THEN 'tiktok' ELSE 'meta' END, \
                      CASE WHEN n % 3 = 0 THEN '00000000-0000-4000-8000-000000000a02'::uuid \
                           ELSE '00000000-0000-4000-8000-000000000a01'::uuid END, \
                      'sample-' || n, ('00000000-0000-4000-9000-' || lpad(((n % {APPS}) + 1)::text, 12, '0'))::uuid, \
                      'Sample campaign ' || n || ' tier ' || (n % 7), 'ACTIVE' \
               FROM generate_series(1, {CAMPAIGNS}) AS n; \
             INSERT INTO agg_campaign_daily (reporting_date, campaign_id, app_id, os, platform_code, spend_usd, \
               impressions, \
                 link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views) \
               SELECT ('2026-11-08'::date + d)::date, c.id, c.app_id, a.os, c.platform_code, \
                      (50 + (n * 7 + d * 13) % 400)::numeric, 10000 + (n * 31 + d) % 50000, 200 + (n + d) % 900, \
                      200 + (n + d) % 900, 20 + (n + d) % 60, 5 + (n + d) % 20, 3000 + (n * 3 + d) % 9000 \
               FROM (SELECT id, app_id, platform_code, row_number() OVER (ORDER BY id) AS n FROM campaigns) c \
               JOIN apps a ON a.id = c.app_id CROSS JOIN generate_series(0, {}) AS d; \
             INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os, attributed_installs, \
                 ad_rev, iap_rev, sub_rev) \
               SELECT ('2026-11-08'::date + d)::date, c.id, NULL, c.app_id, a.os, 10 + (n * 5 + d) % 120, \
                      jsonb_build_object('d7', (20 + (n * 3 + d) % 300)::text), \
                      jsonb_build_object('d7', ((n + d) % 90)::text), jsonb_build_object('d7', '0') \
               FROM (SELECT id, app_id, row_number() OVER (ORDER BY id) AS n FROM campaigns) c \
               JOIN apps a ON a.id = c.app_id CROSS JOIN generate_series(0, {}) AS d; \
             INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age, \
               formula_version_id, \
                 peer_group_key, peer_size, component_scores, score, gates, label, data_trust, inputs_hash) \
               SELECT '2026-12-07', 'campaign', c.id, c.app_id, a.os, c.platform_code, 'd7', \
                      ('00000000-0000-4000-a000-' || right(c.app_id::text, 12))::uuid, 'peer', 150, \
                      '{{\"rev\": 50, \"acq\": 50}}', (n % 100)::numeric, \
                      '{{\"g1_days\": true, \"g2_spend\": true, \"g3_installs\": false, \"g4_trust\": true, \
                        \"g5_stability\": false}}', \
                      (ARRAY['learning', 'candidate', 'winner', 'underperform', 'fatigued'])[1 + n % 5], 88, 'h' || n \
               FROM (SELECT id, app_id, platform_code, row_number() OVER (ORDER BY id) AS n FROM campaigns) c \
               JOIN apps a ON a.id = c.app_id; \
             ANALYZE;",
            DAYS - 1,
            DAYS - 1
        ),
    )
    .await;
}

fn percentile_95(timings: &mut [Duration]) -> Duration {
    timings.sort();
    timings[(timings.len() * 95).div_ceil(100) - 1]
}

async fn measure(router: &axum::Router, endpoint: &str, body: &Value) -> (Duration, Duration, Duration) {
    let first = call(router, endpoint, body.clone()).await;
    assert_eq!(first.status, 200, "{endpoint}: {}", first.body);
    let mut timings = Vec::with_capacity(RUNS);
    for _ in 0..RUNS {
        let started = Instant::now();
        let reply = call(router, endpoint, body.clone()).await;
        timings.push(started.elapsed());
        assert_eq!(reply.status, 200);
    }
    let median = {
        let mut sorted = timings.clone();
        sorted.sort();
        sorted[sorted.len() / 2]
    };
    let max = *timings.iter().max().unwrap();
    (median, percentile_95(&mut timings), max)
}

#[tokio::test]
async fn the_campaign_list_of_4500_campaigns_answers_within_300_ms_at_p95() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 10).await;
    seed_sample(&db.pool).await;
    let router = app(db.pool.clone());
    let apps: Vec<String> = (1..=APPS).map(app_id).collect();
    let apps: Vec<&str> = apps.iter().map(String::as_str).collect();
    let range = json!({"from": "2026-11-08", "to": "2026-12-07"});

    let base = |sort: &str, order: &str| {
        let mut query = list_query(&apps, sort, order, 50);
        query["range"] = range.clone();
        query
    };
    let first_page = call(&router, "campaign-list", base("roas", "desc")).await;
    assert_eq!(first_page.body["total"], json!(CAMPAIGNS));
    assert_eq!(first_page.body["rows"].as_array().unwrap().len(), 50);
    assert!(first_page.body["next_cursor"].is_string());

    let mut cases: Vec<(&str, Value)> = vec![("roas desc", base("roas", "desc"))];
    cases.push(("spend_usd desc", base("spend_usd", "desc")));
    cases.push(("cpi asc", base("cpi", "asc")));
    cases.push(("score desc", base("score", "desc")));
    cases.push(("name asc", base("name", "asc")));
    let mut searched = base("spend_usd", "desc");
    searched["search"] = json!("tier 3");
    cases.push(("search tier 3", searched));
    let mut labelled = base("roas", "desc");
    labelled["label"] = json!("winner");
    cases.push(("label winner", labelled));
    let mut deep = base("roas", "desc");
    deep["cursor"] = first_page.body["next_cursor"].clone();
    cases.push(("second page", deep));

    println!("campaign-list, {CAMPAIGNS} campaigns, {DAYS} days, {RUNS} runs each");
    let mut worst = Duration::ZERO;
    for (label, body) in &cases {
        let (median, p95, max) = measure(&router, "campaign-list", body).await;
        println!("  {label:<16} median {median:>8.1?}  p95 {p95:>8.1?}  max {max:>8.1?}");
        worst = worst.max(p95);
    }

    let mut overview = overview_query(&apps);
    overview["range"] = range.clone();
    let (median, p95, max) = measure(&router, "overview", &overview).await;
    println!("  overview         median {median:>8.1?}  p95 {p95:>8.1?}  max {max:>8.1?}");

    // ANALYTICS_PERF_KEEP=1 leaves the sample database behind for EXPLAIN ANALYZE.
    if std::env::var("ANALYTICS_PERF_KEEP").is_ok() {
        let name: String = sqlx::query_scalar("SELECT current_database()")
            .fetch_one(&db.pool)
            .await
            .unwrap();
        println!("sample database kept: {name}");
    } else {
        assert!(worst < BUDGET, "p95 {worst:?} is not below {BUDGET:?}");
        db.drop_database().await;
        return;
    }
    assert!(worst < BUDGET, "p95 {worst:?} is not below {BUDGET:?}");
}
