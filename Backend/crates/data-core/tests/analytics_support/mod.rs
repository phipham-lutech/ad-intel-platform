#![allow(dead_code)]

// Shared setup of the analytics HTTP tests: a database of its own built from the real migrations, a small scenario of
// Apps, Campaigns, Creatives, rollup rows, Cohorts and Evaluations whose numbers can be checked by hand, and a helper
// that sends a request to the router. The rollup tables are seeded directly, as the rollup job (CORE-005) owns them.

use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use chrono::{DateTime, Utc};
use contracts::runtime::from_value_located;
use data_core::http::analytics::{AnalyticsState, router};
use http_body_util::BodyExt;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;

pub use crate::writer_support::{TestDb, database_url};

pub const TOKEN: &str = "internal-token-for-tests";

pub const APP_A: &str = "00000000-0000-4000-8000-0000000000a1";
pub const APP_B: &str = "00000000-0000-4000-8000-0000000000b1";
pub const APP_X: &str = "00000000-0000-4000-8000-0000000000e1";

pub const C1: &str = "00000000-0000-4000-8000-0000000000c1";
pub const C2: &str = "00000000-0000-4000-8000-0000000000c2";
pub const C3: &str = "00000000-0000-4000-8000-0000000000c3";
pub const C4: &str = "00000000-0000-4000-8000-0000000000c4";
pub const C5: &str = "00000000-0000-4000-8000-0000000000c5";

pub const CR1: &str = "00000000-0000-4000-8000-0000000000d1";
pub const CR2: &str = "00000000-0000-4000-8000-0000000000d2";
pub const CR3: &str = "00000000-0000-4000-8000-0000000000d3";

pub const FORMULA_A: &str = "00000000-0000-4000-8000-0000000000f1";
pub const FORMULA_B: &str = "00000000-0000-4000-8000-0000000000f2";

pub const NOW: &str = "2026-12-14T03:00:00Z";

pub fn fixed_clock() -> data_core::writer::Clock {
    clock_at(NOW)
}

pub fn clock_at(now: &str) -> data_core::writer::Clock {
    let now: DateTime<Utc> = DateTime::parse_from_rfc3339(now).unwrap().with_timezone(&Utc);
    Arc::new(move || now)
}

pub fn app(pool: PgPool) -> axum::Router {
    app_with_lookback(pool, data_core::http::analytics::config::DEFAULT_LOOKBACK_DAYS)
}

pub fn app_with_lookback(pool: PgPool, lookback_days: u32) -> axum::Router {
    app_at(pool, NOW, lookback_days)
}

pub fn app_at(pool: PgPool, now: &str, lookback_days: u32) -> axum::Router {
    router(
        AnalyticsState {
            pool,
            clock: clock_at(now),
            lookback_days,
        },
        TOKEN,
    )
}

pub struct Reply {
    pub status: StatusCode,
    pub body: Value,
}

impl Reply {
    // The body read through the typed contract: it fails on a pattern, a bound, a missing or an unknown field.
    pub fn contract<T: DeserializeOwned>(&self) -> T {
        from_value_located(self.body.clone())
            .unwrap_or_else(|error| panic!("breaks the contract: {error}\n{}", self.body))
    }
}

pub async fn send(router: &axum::Router, path: &str, token: Option<&str>, body: &str) -> Reply {
    let mut request = Request::builder()
        .method("POST")
        .uri(path)
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(token) = token {
        request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    let response = router
        .clone()
        .oneshot(request.body(Body::from(body.to_owned())).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Reply { status, body }
}

pub async fn call(router: &axum::Router, endpoint: &str, body: Value) -> Reply {
    send(
        router,
        &format!("/internal/analytics/{endpoint}"),
        Some(TOKEN),
        &body.to_string(),
    )
    .await
}

pub fn range() -> Value {
    json!({"from": "2026-12-01", "to": "2026-12-07"})
}

pub fn overview_query(apps: &[&str]) -> Value {
    json!({"app_ids": apps, "os": null, "platform_code": null, "range": range(), "cohort_age": "d7"})
}

pub fn list_query(apps: &[&str], sort: &str, order: &str, limit: u32) -> Value {
    json!({
        "app_ids": apps, "os": null, "platform_code": null, "range": range(), "cohort_age": "d7", "label": null,
        "search": null, "sort": {"field": sort, "order": order}, "cursor": null, "limit": limit
    })
}

pub fn creative_query(apps: &[&str], sort: &str, order: &str, limit: u32) -> Value {
    json!({
        "app_ids": apps, "os": null, "platform_code": null, "range": range(), "cohort_age": "d7", "label": null,
        "attributes": [], "search": null, "sort": {"field": sort, "order": order}, "cursor": null, "limit": limit
    })
}

pub fn summary_query(apps: &[&str]) -> Value {
    json!({"app_ids": apps, "os": null, "platform_code": null, "range": range()})
}

pub async fn run(pool: &PgPool, sql: &str) {
    sqlx::raw_sql(sql)
        .execute(pool)
        .await
        .unwrap_or_else(|error| panic!("{error}\n{sql}"));
}

// One App, an Ad Account on the platforms the scenario uses.
async fn catalog(pool: &PgPool) {
    run(
        pool,
        &format!(
            "SELECT ensure_fact_partitions('2026-11-01', '2026-12-31'); \
             INSERT INTO apps (id, store_id, os, name, monetization) VALUES \
               ('{APP_A}', 'com.example.puzzle', 'android', 'Puzzle', 'iaa'), \
               ('{APP_B}', 'com.example.racer', 'ios', 'Racer', 'sub'), \
               ('{APP_X}', 'com.example.foreign', 'android', 'Foreign', 'iaa'); \
             INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone) VALUES \
               ('00000000-0000-4000-8000-000000000a01', 'meta', 'act_1', 'Meta', 'USD', 'Asia/Ho_Chi_Minh'), \
               ('00000000-0000-4000-8000-000000000a02', 'tiktok', 'adv_1', 'TikTok', 'USD', 'Asia/Ho_Chi_Minh'); \
             INSERT INTO campaigns (id, platform_code, ad_account_id, external_id, app_id, name, status) VALUES \
               ('{C1}', 'meta', '00000000-0000-4000-8000-000000000a01', 'c1', '{APP_A}', 'Puzzle Meta Winner', \
                 'ACTIVE'), \
               ('{C2}', 'tiktok', '00000000-0000-4000-8000-000000000a02', 'c2', '{APP_A}', 'Puzzle TikTok Test', \
                 'ACTIVE'), \
               ('{C3}', 'meta', '00000000-0000-4000-8000-000000000a01', 'c3', '{APP_B}', 'Racer Meta iOS', 'PAUSED'), \
               ('{C4}', 'meta', '00000000-0000-4000-8000-000000000a01', 'c4', '{APP_X}', 'Foreign campaign', \
                 'ACTIVE'), \
               ('{C5}', 'meta', '00000000-0000-4000-8000-000000000a01', 'c5', '{APP_A}', 'Puzzle Meta Pending', \
                 'ACTIVE'); \
             INSERT INTO creatives (id, display_name) VALUES \
               ('{CR1}', 'UGC hook A'), ('{CR2}', 'Static B'), ('{CR3}', 'Platform only C'); \
             INSERT INTO platform_media (id, platform_code, ad_account_id, external_ref, kind, thumbnail_url, \
               creative_id) VALUES \
               ('00000000-0000-4000-8000-000000000b01', 'meta', '00000000-0000-4000-8000-000000000a01', 'pm1', \
                 'video', \
                'https://cdn.example.com/cr1.jpg', '{CR1}'), \
               ('00000000-0000-4000-8000-000000000b02', 'tiktok', '00000000-0000-4000-8000-000000000a02', 'pm2', \
                 'image', \
                NULL, '{CR2}'), \
               ('00000000-0000-4000-8000-000000000b03', 'meta', '00000000-0000-4000-8000-000000000a01', 'pm3', \
                 'image', \
                'https://cdn.example.com/cr3.jpg', '{CR3}'); \
             INSERT INTO ads (id, campaign_id, external_id, name, platform_media_id, status) VALUES \
               ('00000000-0000-4000-8000-000000000e01', '{C1}', 'ad1', 'Ad 1', \
                 '00000000-0000-4000-8000-000000000b01', 'ACTIVE'), \
               ('00000000-0000-4000-8000-000000000e02', '{C1}', 'ad2', 'Ad 2', \
                '00000000-0000-4000-8000-000000000b03', 'ACTIVE');"
        ),
    )
    .await;
}

// One row per day 2026-12-01..07 of agg_campaign_daily. `ct`, `vt` and `hooks` are NULL for a platform that does not
// report them.
pub struct Daily<'a> {
    pub campaign: &'a str,
    pub app: &'a str,
    pub os: &'a str,
    pub platform: &'a str,
    pub spend: &'a str,
    pub impressions: i64,
    pub clicks: i64,
    pub ct: Option<i64>,
    pub vt: Option<i64>,
    pub hooks: Option<i64>,
}

fn nullable(value: Option<i64>) -> String {
    value.map_or_else(|| "NULL".to_owned(), |number| number.to_string())
}

pub async fn seed_daily(pool: &PgPool, row: &Daily<'_>) {
    run(
        pool,
        &format!(
            "INSERT INTO agg_campaign_daily (reporting_date, campaign_id, app_id, os, platform_code, spend_usd, \
               impressions, link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views) \
             SELECT day::date, '{}', '{}', '{}', '{}', {}, {}, {}, {}, {}, {}, {} \
             FROM generate_series('2026-12-01'::date, '2026-12-07'::date, '1 day') AS day",
            row.campaign,
            row.app,
            row.os,
            row.platform,
            row.spend,
            row.impressions,
            row.clicks,
            row.clicks,
            nullable(row.ct),
            nullable(row.vt),
            nullable(row.hooks)
        ),
    )
    .await;
}

pub struct CreativeDaily<'a> {
    pub creative: &'a str,
    pub app: &'a str,
    pub os: &'a str,
    pub platform: &'a str,
    pub spend: &'a str,
    pub impressions: i64,
    pub clicks: i64,
    pub ct: Option<i64>,
    pub hooks: Option<i64>,
}

pub async fn seed_creative_daily(pool: &PgPool, row: &CreativeDaily<'_>) {
    run(
        pool,
        &format!(
            "INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd, \
               impressions, link_clicks, all_clicks, click_through_installs, hook_views) \
             SELECT day::date, '{}', '{}', '{}', '{}', {}, {}, {}, {}, {}, {} \
             FROM generate_series('2026-12-01'::date, '2026-12-07'::date, '1 day') AS day",
            row.creative,
            row.platform,
            row.app,
            row.os,
            row.spend,
            row.impressions,
            row.clicks,
            row.clicks,
            nullable(row.ct),
            nullable(row.hooks)
        ),
    )
    .await;
}

// One Cohort row per install day 2026-12-01..07. `installs`, `ad`, `iap` and `sub` are SQL expressions over `i`, the
// day number 1..7; `ad`, `iap` and `sub` give the value at Cohort Age d7, every other age stays Pending.
pub struct CohortDaily<'a> {
    pub campaign: &'a str,
    pub creative: Option<&'a str>,
    pub app: &'a str,
    pub os: &'a str,
    pub installs: &'a str,
    pub ad: &'a str,
    pub iap: &'a str,
    pub sub: &'a str,
}

pub async fn seed_cohorts(pool: &PgPool, row: &CohortDaily<'_>) {
    let creative = row.creative.map_or_else(|| "NULL".to_owned(), |id| format!("'{id}'"));
    let map = |expression: &str| format!("jsonb_build_object('d7', ({expression})::text, 'd30', NULL)");
    run(
        pool,
        &format!(
            "INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os, attributed_installs, \
               ad_rev, iap_rev, sub_rev) \
             SELECT ('2026-12-01'::date + (i - 1))::date, '{}', {creative}, '{}', '{}', {}, {}, {}, {} \
             FROM generate_series(1, 7) AS i",
            row.campaign,
            row.app,
            row.os,
            row.installs,
            map(row.ad),
            map(row.iap),
            map(row.sub)
        ),
    )
    .await;
}

pub struct Evaluation<'a> {
    pub n: u32,
    pub level: &'a str,
    pub subject: &'a str,
    pub platform: &'a str,
    pub date: &'a str,
    pub label: &'a str,
    pub score: &'a str,
    pub gates: &'a str,
    pub components: &'a str,
}

// Every Evaluation of the scenario is for App A on Android with Formula Version A.
pub async fn seed_evaluation(pool: &PgPool, row: &Evaluation<'_>) {
    let id = format!("00000000-0000-4000-8000-00000000e{:03}", row.n);
    let platform_only = row.level == "creative" && row.label == "candidate" && row.subject == CR3;
    let peers = if row.score == "NULL" { 3 } else { 9 };
    let trust = if row.score == "NULL" { "NULL" } else { "91.0" };
    run(
        pool,
        &format!(
            "INSERT INTO evaluations (id, eval_date, level, subject_id, app_id, os, platform_code, cohort_age, \
               formula_version_id, peer_group_key, peer_size, component_scores, score, gates, label, data_trust, \
               platform_only, inputs_hash, opportunity) \
             VALUES ('{id}', '{}', '{}', '{}', '{APP_A}', 'android', '{}', 'd7', '{FORMULA_A}', 'peer', {peers}, \
               '{}', {}, '{}', '{}', {trust}, {platform_only}, 'hash-{id}', round(({})::numeric / 2, 2))",
            row.date, row.level, row.subject, row.platform, row.components, row.score, row.gates, row.label, row.score
        ),
    )
    .await;
}

const ALL_GATES: &str =
    r#"{"g1_days": true, "g2_spend": true, "g3_installs": true, "g4_trust": true, "g5_stability": true}"#;
const LEARNING_GATES: &str =
    r#"{"g1_days": false, "g2_spend": true, "g3_installs": true, "g4_trust": false, "g5_stability": false}"#;
const COMPONENTS: &str = r#"{"rev": 90, "acq": 80, "conv": "70.5", "ret": null, "stab": 85, "trust": 91}"#;

// The scenario every analytics test reads. Numbers, range 2026-12-01..07, Cohort Age d7:
//   C1 meta   App A  spend 100/day  impressions 20,000  clicks 400  ct 40 vt 10 hooks 6,000
//             installs 50/day, ad revenue 100..160/day (+ iap 40, never counted) => ROAS 1.3, CPI 2, IPM 2.5
//   C2 tiktok App A  spend 200/day  impressions 50,000  clicks 1,000 ct 100 vt NULL hooks 10,000
//             installs 110/day (100 by CR2, 10 not broken down), revenue 110/day => CPI 1.818182, ROAS 0.55
//   C3 meta   App B  spend 300/day  installs 80/day except day 3 which is Pending (NULL), ad revenue 30 + iap 10
//   C4 meta   App X  spend 999/day  (never in scope)
//   C5 meta   App A  spend 50/day   no Cohort row at all
pub async fn seed_scenario(pool: &PgPool) {
    catalog(pool).await;
    let meta = |campaign, app, os, spend, impressions, clicks| Daily {
        campaign,
        app,
        os,
        platform: "meta",
        spend,
        impressions,
        clicks,
        ct: Some(40),
        vt: Some(10),
        hooks: Some(6_000),
    };
    seed_daily(pool, &meta(C1, APP_A, "android", "100", 20_000, 400)).await;
    seed_daily(
        pool,
        &Daily {
            campaign: C2,
            app: APP_A,
            os: "android",
            platform: "tiktok",
            spend: "200",
            impressions: 50_000,
            clicks: 1_000,
            ct: Some(100),
            vt: None,
            hooks: Some(10_000),
        },
    )
    .await;
    seed_daily(pool, &meta(C3, APP_B, "ios", "300", 80_000, 1_500)).await;
    seed_daily(pool, &meta(C4, APP_X, "android", "999", 90_000, 1_800)).await;
    seed_daily(pool, &meta(C5, APP_A, "android", "50", 10_000, 200)).await;

    seed_creative_daily(
        pool,
        &CreativeDaily {
            creative: CR1,
            app: APP_A,
            os: "android",
            platform: "meta",
            spend: "100",
            impressions: 20_000,
            clicks: 400,
            ct: Some(40),
            hooks: Some(6_000),
        },
    )
    .await;
    seed_creative_daily(
        pool,
        &CreativeDaily {
            creative: CR2,
            app: APP_A,
            os: "android",
            platform: "tiktok",
            spend: "200",
            impressions: 50_000,
            clicks: 1_000,
            ct: Some(100),
            hooks: Some(10_000),
        },
    )
    .await;
    seed_creative_daily(
        pool,
        &CreativeDaily {
            creative: CR3,
            app: APP_A,
            os: "android",
            platform: "meta",
            spend: "30",
            impressions: 6_000,
            clicks: 100,
            ct: Some(10),
            hooks: Some(1_200),
        },
    )
    .await;

    seed_cohorts(
        pool,
        &CohortDaily {
            campaign: C1,
            creative: Some(CR1),
            app: APP_A,
            os: "android",
            installs: "50",
            ad: "90 + 10 * i",
            iap: "40",
            sub: "0",
        },
    )
    .await;
    seed_cohorts(
        pool,
        &CohortDaily {
            campaign: C2,
            creative: Some(CR2),
            app: APP_A,
            os: "android",
            installs: "100",
            ad: "100",
            iap: "0",
            sub: "0",
        },
    )
    .await;
    seed_cohorts(
        pool,
        &CohortDaily {
            campaign: C2,
            creative: None,
            app: APP_A,
            os: "android",
            installs: "10",
            ad: "10",
            iap: "0",
            sub: "0",
        },
    )
    .await;
    seed_cohorts(
        pool,
        &CohortDaily {
            campaign: C3,
            creative: None,
            app: APP_B,
            os: "ios",
            installs: "CASE WHEN i = 3 THEN NULL ELSE 80 END",
            ad: "30",
            iap: "10",
            sub: "0",
        },
    )
    .await;

    run(
        pool,
        &format!(
            "INSERT INTO formula_versions (id, app_id, os, weights, thresholds, status) VALUES \
               ('{FORMULA_A}', '{APP_A}', 'android', \
                '{{\"rev\": 0.35, \"acq\": 0.20, \"conv\": 0.15, \"ret\": 0.10, \"stab\": 0.10, \"trust\": 0.10}}', \
                '{{\"winner_min_days\": 7, \"winner_min_spend_usd\": 500, \"winner_min_installs\": 300}}', 'draft'), \
               ('{FORMULA_B}', '{APP_B}', 'ios', \
                '{{\"rev\": 0.35, \"acq\": 0.20, \"conv\": 0.15, \"ret\": 0.10, \"stab\": 0.10, \"trust\": 0.10}}', \
                '{{}}', 'draft')"
        ),
    )
    .await;
    let evaluate = |n, level, subject, platform, date, label, score, gates, components| Evaluation {
        n,
        level,
        subject,
        platform,
        date,
        label,
        score,
        gates,
        components,
    };
    // C1: an older candidate, the winner of the range end, and a later Evaluation that must not be read.
    for row in [
        evaluate(
            1,
            "campaign",
            C1,
            "meta",
            "2026-12-05",
            "candidate",
            "66.0",
            ALL_GATES,
            COMPONENTS,
        ),
        evaluate(
            2,
            "campaign",
            C1,
            "meta",
            "2026-12-07",
            "winner",
            "82.5",
            ALL_GATES,
            COMPONENTS,
        ),
        evaluate(
            3,
            "campaign",
            C1,
            "meta",
            "2026-12-10",
            "fatigued",
            "40.0",
            ALL_GATES,
            COMPONENTS,
        ),
        evaluate(
            4,
            "campaign",
            C2,
            "tiktok",
            "2026-12-07",
            "learning",
            "NULL",
            LEARNING_GATES,
            "{}",
        ),
        evaluate(
            5,
            "creative",
            CR1,
            "meta",
            "2026-12-07",
            "winner",
            "80.0",
            ALL_GATES,
            COMPONENTS,
        ),
        evaluate(
            6,
            "creative",
            CR2,
            "tiktok",
            "2026-12-07",
            "candidate",
            "66.0",
            ALL_GATES,
            COMPONENTS,
        ),
        evaluate(
            7,
            "creative",
            CR3,
            "meta",
            "2026-12-07",
            "candidate",
            "55.0",
            LEARNING_GATES,
            "{}",
        ),
    ] {
        seed_evaluation(pool, &row).await;
    }

    run(
        pool,
        &format!(
            "INSERT INTO label_history (level, subject_id, app_id, os, platform_code, from_label, to_label, \
              changed_on) \
             VALUES ('campaign', '{C1}', '{APP_A}', 'android', 'meta', 'candidate', 'winner', '2026-12-07'), \
                    ('campaign', '{C1}', '{APP_A}', 'android', 'meta', NULL, 'candidate', '2026-12-05'), \
                    ('creative', '{CR2}', '{APP_A}', 'android', 'tiktok', 'learning', 'candidate', '2026-12-06'), \
                    ('campaign', '{C4}', '{APP_X}', 'android', 'meta', NULL, 'winner', '2026-12-06'); \
             INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence) VALUES \
               ('{CR1}', 'format', 'manual', 'ugc', 1), ('{CR1}', 'hook_type', 'manual', 'question', 1), \
               ('{CR1}', 'hook_type', 'ai', 'shock', 0.6), ('{CR2}', 'format', 'enrichment', 'static', 0.95);"
        ),
    )
    .await;

    // The hourly facts of C1 behind the child Creatives: Ad 1 shows CR1 (70 of the 100 a day), Ad 2 shows CR3 (30).
    run(
        pool,
        &format!(
            "INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, \
               platform_code, spend_original, original_currency, fx_rate_applied, spend_usd, impressions, link_clicks) \
             SELECT day::date, 0, ad.id, '{C1}', '{APP_A}', 'android', 'meta', ad.spend, 'USD', 1, ad.spend, 0, 0 \
             FROM generate_series('2026-12-01'::date, '2026-12-07'::date, '1 day') AS day, \
                  (VALUES ('00000000-0000-4000-8000-000000000e01'::uuid, 70), \
                          ('00000000-0000-4000-8000-000000000e02'::uuid, 30)) AS ad (id, spend)"
        ),
    )
    .await;
}
