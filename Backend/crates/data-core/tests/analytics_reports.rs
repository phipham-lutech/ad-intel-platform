// Daily report, country report and Creative detail of the internal analytics HTTP against a real Postgres, on the
// shared scenario (range 2026-12-01..07, today 2026-12-15 in UTC+7). Its Cohorts only hold d7, and an install day has
// reached d7 once install + 7 < today, so every install day has and Dn is read at d7 while d0 stays Pending.

mod analytics_support;
mod writer_support;

use analytics_support::*;
use axum::http::StatusCode;
use contracts::analytics_country_report_v1::AnalyticsCountryReport;
use contracts::analytics_creative_detail_v1::AnalyticsCreativeDetail;
use contracts::analytics_daily_report_v1::AnalyticsDailyReport;
use data_core::http::analytics::config::DEFAULT_LOOKBACK_DAYS;
use serde_json::{Value, json};

async fn scenario() -> Option<(TestDb, axum::Router)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    let router = app_at(db.pool.clone(), "2026-12-15T03:00:00Z", DEFAULT_LOOKBACK_DAYS);
    Some((db, router))
}

fn daily(level: &str, subject: &str) -> Value {
    json!({"app_ids": [APP_A, APP_B], "level": level, "subject_id": subject, "range": range()})
}

fn at<'a>(value: &'a Value, pointer: &str) -> &'a Value {
    value
        .pointer(pointer)
        .unwrap_or_else(|| panic!("no {pointer} in {value}"))
}

fn measure(value: &str) -> Value {
    json!({"value": value, "pending": false})
}

fn pending() -> Value {
    json!({"value": null, "pending": true})
}

fn undefined() -> Value {
    json!({"value": null, "pending": false})
}

#[tokio::test]
async fn a_campaign_day_by_day_reads_dn_at_the_oldest_reached_age_and_splits_counted_revenue() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "daily-report", daily("campaign", C1)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let _: AnalyticsDailyReport = reply.contract();
    let body = &reply.body;

    let days = at(body, "/days").as_array().unwrap();
    assert_eq!(days.len(), 7);
    assert_eq!(at(&days[0], "/date"), &json!("2026-12-01"));
    assert_eq!(at(&days[0], "/figures/dn_age"), &json!("d7"));
    // Day 1: ad 100 at d7 over a Spend of 100. App A is IAA, so the 40 of IAP counts 0.
    assert_eq!(at(&days[0], "/figures/earned_dn/ad"), &measure("100"));
    assert_eq!(at(&days[0], "/figures/earned_dn/iap"), &measure("0"));
    assert_eq!(at(&days[0], "/figures/earned_dn/counted"), &measure("100"));
    assert_eq!(at(&days[0], "/figures/roas_dn/counted"), &measure("1"));
    assert_eq!(at(&days[0], "/figures/earned_d0/counted"), &pending());
    assert_eq!(at(&days[0], "/figures/ctr"), &measure("0.02"));
    assert_eq!(at(&days[0], "/figures/hook_rate"), &measure("0.3"));
    assert_eq!(at(&days[0], "/figures/platform_installs"), &measure("50"));
    assert_eq!(at(&days[0], "/figures/installs"), &measure("50"));

    let totals = at(body, "/totals");
    assert_eq!(at(totals, "/spend_usd"), &json!("700"));
    assert_eq!(at(totals, "/dn_age"), &Value::Null);
    // 100 + 110 + ... + 160 = 910 over 700
    assert_eq!(at(totals, "/earned_dn/counted"), &measure("910"));
    assert_eq!(at(totals, "/roas_dn/counted"), &measure("1.3"));
    assert_eq!(at(totals, "/cpi"), &measure("2"));
    assert_eq!(at(totals, "/ipm"), &measure("2.5"));
    assert_eq!(
        at(body, "/freshness"),
        &json!({"delivery_synced_at": null, "cohort_synced_at": null})
    );
    db.drop_database().await;
}

#[tokio::test]
async fn an_install_day_whose_d7_ends_today_has_not_reached_dn_yet() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    // Today is 2026-12-14 (UTC+7): the cohort curve counts d7 of 2026-12-07 as not matured, and so does this report.
    let router = app(db.pool.clone());
    let reply = call(&router, "daily-report", daily("campaign", C1)).await;
    let days = at(&reply.body, "/days").as_array().unwrap();
    assert_eq!(at(&days[5], "/date"), &json!("2026-12-06"));
    assert_eq!(at(&days[5], "/figures/dn_age"), &json!("d7"));
    assert_eq!(at(&days[6], "/date"), &json!("2026-12-07"));
    assert_eq!(at(&days[6], "/figures/dn_age"), &Value::Null);
    assert_eq!(at(&days[6], "/figures/earned_dn/counted"), &pending());
    db.drop_database().await;
}

#[tokio::test]
async fn the_streams_of_a_subscription_app_are_their_counted_share_and_sum_to_counted() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "UPDATE fact_cohort_daily SET sub_rev = jsonb_set(sub_rev, '{{d7}}', '\"100\"') WHERE campaign_id = '{C3}'"
        ),
    )
    .await;
    let reply = call(&router, "daily-report", daily("campaign", C3)).await;
    let totals = at(&reply.body, "/totals");
    // App B is a sub App on iOS: ad 30, iap not counted, sub 100 x 0.70, seven days.
    assert_eq!(at(totals, "/earned_dn/ad"), &measure("210"));
    assert_eq!(at(totals, "/earned_dn/iap"), &measure("0"));
    assert_eq!(at(totals, "/earned_dn/sub"), &measure("490"));
    assert_eq!(at(totals, "/earned_dn/counted"), &measure("700"));
    assert_eq!(at(totals, "/roas_dn/sub"), &measure("0.233333"));
    // Day 3's Attributed Installs are Pending: the installs of the range are too.
    assert_eq!(at(totals, "/installs"), &pending());
    db.drop_database().await;
}

#[tokio::test]
async fn a_dn_age_whose_revenue_is_not_in_falls_back_and_a_day_without_any_is_pending() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "UPDATE fact_cohort_daily SET ad_rev = ad_rev || '{{\"d3\": \"5\"}}' WHERE campaign_id = '{C1}' \
               AND install_date = '2026-12-02'; \
             UPDATE fact_cohort_daily SET ad_rev = ad_rev - 'd7' WHERE campaign_id = '{C1}' \
               AND install_date IN ('2026-12-02', '2026-12-03')"
        ),
    )
    .await;
    let reply = call(&router, "daily-report", daily("campaign", C1)).await;
    let days = at(&reply.body, "/days").as_array().unwrap();
    assert_eq!(at(&days[1], "/figures/dn_age"), &json!("d3"));
    assert_eq!(at(&days[1], "/figures/earned_dn/counted"), &measure("5"));
    assert_eq!(at(&days[2], "/figures/dn_age"), &Value::Null);
    assert_eq!(at(&days[2], "/figures/earned_dn/counted"), &pending());
    // 910 - 110 - 120 + 5, over the Spend of the six days that have a Dn.
    let totals = at(&reply.body, "/totals");
    assert_eq!(at(totals, "/earned_dn/counted"), &measure("685"));
    assert_eq!(at(totals, "/roas_dn/counted"), &measure("1.141667"));
    // Each age sums its own days: d3 is in for one, d7 for the five of seven that kept it and have finished it.
    let ages: Vec<_> = at(&reply.body, "/cohort_ages")
        .as_array()
        .unwrap()
        .iter()
        .map(|found| {
            (
                at(found, "/age"),
                at(found, "/install_days"),
                at(found, "/earned/counted"),
            )
        })
        .collect();
    assert_eq!(
        ages,
        vec![
            (&json!("d3"), &json!(1), &measure("5")),
            (&json!("d7"), &json!(5), &measure("680"))
        ]
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_creative_has_hook_rate_for_video_only() {
    let Some((db, router)) = scenario().await else { return };
    let video = call(&router, "daily-report", daily("creative", CR1)).await;
    assert_eq!(video.status, StatusCode::OK, "{}", video.body);
    let _: AnalyticsDailyReport = video.contract();
    assert_eq!(at(&video.body, "/totals/hook_rate"), &measure("0.3"));
    // Adjust broke the scenario's installs down by CR1, so its revenue is known.
    assert_eq!(at(&video.body, "/totals/earned_dn/counted"), &measure("910"));

    let image = call(&router, "daily-report", daily("creative", CR3)).await;
    assert_eq!(at(&image.body, "/totals/hook_rate"), &undefined());
    assert_eq!(at(&image.body, "/totals/earned_dn/counted"), &pending());
    assert_eq!(at(&image.body, "/totals/spend_usd"), &json!("210"));
    db.drop_database().await;
}

// CR1 also ran on TikTok: 2,000 hook views (2 s) over 10,000 impressions a day, next to Meta's 6,000 (3 s) over 20,000.
async fn run_cr1_on_tiktok_too(db: &TestDb) {
    seed_creative_daily(
        &db.pool,
        &CreativeDaily {
            creative: CR1,
            app: APP_A,
            os: "android",
            platform: "tiktok",
            spend: "50",
            impressions: 10_000,
            clicks: 100,
            ct: None,
            hooks: Some(2_000),
        },
    )
    .await;
}

#[tokio::test]
async fn a_creative_on_two_ad_platforms_has_no_blended_hook_rate_day_by_day() {
    let Some((db, router)) = scenario().await else { return };
    run_cr1_on_tiktok_too(&db).await;
    let reply = call(&router, "daily-report", daily("creative", CR1)).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let _: AnalyticsDailyReport = reply.contract();

    assert_eq!(at(&reply.body, "/totals/hook_rate"), &undefined());
    assert_eq!(
        at(&reply.body, "/totals/spend_usd"),
        &json!("1050"),
        "the Spend still adds up"
    );
    let days = at(&reply.body, "/days").as_array().unwrap();
    assert!(days.iter().all(|day| at(day, "/figures/hook_rate") == &undefined()));
    db.drop_database().await;
}

#[tokio::test]
async fn a_creative_on_one_platform_a_day_keeps_the_hook_rate_of_that_day_only() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd, \
               impressions, link_clicks, all_clicks, hook_views) \
             VALUES ('2026-12-07', '{CR1}', 'tiktok', '{APP_A}', 'android', 50, 10000, 100, 100, 2000)"
        ),
    )
    .await;
    let reply = call(&router, "daily-report", daily("creative", CR1)).await;
    let days = at(&reply.body, "/days").as_array().unwrap();
    assert_eq!(
        at(&days[0], "/figures/hook_rate"),
        &measure("0.3"),
        "Meta alone on 2026-12-01"
    );
    assert_eq!(
        at(&days[6], "/figures/hook_rate"),
        &undefined(),
        "Meta and TikTok on 2026-12-07"
    );
    assert_eq!(at(&reply.body, "/totals/hook_rate"), &undefined());
    db.drop_database().await;
}

#[tokio::test]
async fn the_creative_detail_of_two_platforms_has_a_hook_rate_per_platform_and_none_blended() {
    let Some((db, router)) = scenario().await else { return };
    run_cr1_on_tiktok_too(&db).await;
    let reply = call(
        &router,
        "creative-detail",
        json!({"app_ids": [APP_A, APP_B], "creative_id": CR1, "range": range()}),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let detail: AnalyticsCreativeDetail = reply.contract();
    let _ = detail;

    assert_eq!(at(&reply.body, "/hook_rate_percent"), &undefined());
    assert_eq!(at(&reply.body, "/delivery/hook_rate"), &undefined());
    assert_eq!(
        at(&reply.body, "/hook_rate_by_platform"),
        &json!([
            {"platform_code": "meta", "hook_rate_percent": measure("30")},
            {"platform_code": "tiktok", "hook_rate_percent": measure("20")},
        ])
    );
    db.drop_database().await;
}

#[tokio::test]
async fn the_creative_detail_of_one_platform_is_unchanged_and_has_an_empty_platform_split() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(
        &router,
        "creative-detail",
        json!({"app_ids": [APP_A, APP_B], "creative_id": CR1, "range": range()}),
    )
    .await;
    assert_eq!(at(&reply.body, "/hook_rate_percent"), &measure("30"));
    assert_eq!(at(&reply.body, "/hook_rate_by_platform"), &json!([]));
    db.drop_database().await;
}

#[tokio::test]
async fn a_subject_outside_the_scope_or_unknown_is_not_found() {
    let Some((db, router)) = scenario().await else { return };
    let foreign = call(&router, "daily-report", daily("campaign", C4)).await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);
    let unknown = call(
        &router,
        "daily-report",
        daily("creative", "00000000-0000-4000-8000-0000000000ff"),
    )
    .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
    let mut nothing = daily("campaign", C1);
    nothing["app_ids"] = json!([]);
    assert_eq!(
        call(&router, "daily-report", nothing).await.status,
        StatusCode::NOT_FOUND
    );
    db.drop_database().await;
}

#[tokio::test]
async fn freshness_is_the_latest_successful_pull_of_the_ad_account_and_the_app() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status, \
               last_synced_at) VALUES \
               ('meta', '00000000-0000-4000-8000-000000000a01', '2026-12-07', 3, 'delivery', 'ok', \
                 '2026-12-14T02:15:00Z'), \
               ('meta', '00000000-0000-4000-8000-000000000a01', '2026-12-07', 4, 'delivery', 'pending', \
                 '2026-12-14T02:45:00Z'), \
               ('meta', '00000000-0000-4000-8000-000000000a01', '2026-12-12', 0, 'delivery', 'ok', \
                 '2026-12-14T02:50:00Z'); \
             INSERT INTO adjust_app_map (app_id, adjust_app_token) VALUES ('{APP_A}', 'tok_a'); \
             INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind, status, \
               last_synced_at) VALUES ('adjust', 'tok_a', '2026-12-13', 0, 'cohort', 'ok', '2026-12-14T01:00:00Z')"
        ),
    )
    .await;
    let reply = call(&router, "daily-report", daily("campaign", C1)).await;
    assert_eq!(
        at(&reply.body, "/freshness"),
        &json!({"delivery_synced_at": "2026-12-14T02:15:00.000Z", "cohort_synced_at": "2026-12-14T01:00:00.000Z"})
    );
    db.drop_database().await;
}

#[tokio::test]
async fn freshness_counts_a_pull_that_found_the_payload_unchanged() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status, \
               last_synced_at, checked_at) VALUES \
               ('meta', '00000000-0000-4000-8000-000000000a01', '2026-12-07', 3, 'delivery', 'ok', \
                 '2026-12-14T02:15:00Z', '2026-12-14T06:15:00Z'); \
             INSERT INTO adjust_app_map (app_id, adjust_app_token) VALUES ('{APP_A}', 'tok_a'); \
             INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind, status, \
               last_synced_at, checked_at) \
             VALUES ('adjust', 'tok_a', '2026-12-13', 0, 'cohort', 'ok', '2026-12-14T01:00:00Z', '2026-12-14T07:00:00Z')"
        ),
    )
    .await;
    let reply = call(&router, "daily-report", daily("campaign", C1)).await;
    assert_eq!(
        at(&reply.body, "/freshness"),
        &json!({"delivery_synced_at": "2026-12-14T06:15:00.000Z", "cohort_synced_at": "2026-12-14T07:00:00.000Z"})
    );
    db.drop_database().await;
}

#[tokio::test]
async fn the_creative_detail_lists_its_campaigns_and_ads_and_when_it_ran() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(
        &router,
        "creative-detail",
        json!({"app_ids": [APP_A, APP_B], "creative_id": CR1, "range": range()}),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let _: AnalyticsCreativeDetail = reply.contract();
    let body = &reply.body;
    assert_eq!(at(body, "/first_delivery_date"), &json!("2026-12-01"));
    assert_eq!(at(body, "/last_delivery_date"), &json!("2026-12-07"));
    assert_eq!(at(body, "/delivery/spend_usd"), &json!("700"));
    assert_eq!(at(body, "/delivery/hook_rate"), &measure("0.3"));
    assert_eq!(at(body, "/hook_rate_percent"), &measure("30"));
    assert_eq!(
        at(body, "/campaigns"),
        &json!([{
            "campaign_id": C1, "name": "Puzzle Meta Winner", "platform_code": "meta", "app_id": APP_A,
            "os": "android", "status": "ACTIVE", "spend_usd": "490", "impressions": 0
        }])
    );
    assert_eq!(
        at(body, "/ads"),
        &json!([{
            "ad_id": "00000000-0000-4000-8000-000000000e01", "external_id": "ad1", "name": "Ad 1", "status": "ACTIVE",
            "campaign_id": C1, "campaign_name": "Puzzle Meta Winner", "spend_usd": "490"
        }])
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_campaign_by_country_ranks_by_spend_with_zz_for_unknown() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "INSERT INTO fact_delivery_country_daily (reporting_date, ad_id, campaign_id, app_id, os, platform_code, \
               country_code, spend_original, original_currency, fx_rate_applied, spend_usd, impressions, link_clicks, \
               click_through_installs, view_through_installs) \
             SELECT day::date, '00000000-0000-4000-8000-000000000e01', '{C1}', '{APP_A}', 'android', 'meta', c.code, \
                    c.spend, 'USD', 1, c.spend, c.spend * 100, c.spend * 2, 4, 1 \
             FROM generate_series('2026-12-01'::date, '2026-12-07'::date, '1 day') AS day, \
                  (VALUES ('VN', 60), ('US', 30), ('ZZ', 10)) AS c (code, spend); \
             INSERT INTO fact_cohort_country_daily (install_date, campaign_id, app_id, os, country_code, \
               attributed_installs, ad_rev, iap_rev, sub_rev) \
             SELECT day::date, '{C1}', '{APP_A}', 'android', c.code, 20, \
                    jsonb_build_object('d0', c.ad0::text, 'd7', c.ad7::text), '{{}}', '{{}}' \
             FROM generate_series('2026-12-01'::date, '2026-12-07'::date, '1 day') AS day, \
                  (VALUES ('VN', 30, 90), ('US', 20, 45)) AS c (code, ad0, ad7)"
        ),
    )
    .await;
    let reply = call(
        &router,
        "country-report",
        json!({"app_ids": [APP_A], "campaign_id": C1, "range": range()}),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let _: AnalyticsCountryReport = reply.contract();
    let rows = at(&reply.body, "/rows").as_array().unwrap();
    let codes: Vec<&str> = rows.iter().map(|row| row["country_code"].as_str().unwrap()).collect();
    assert_eq!(codes, ["VN", "US", "ZZ"]);
    assert_eq!(at(&rows[0], "/figures/spend_usd"), &measure("420"));
    assert_eq!(at(&rows[0], "/figures/roas_d0/counted"), &measure("0.5"));
    assert_eq!(at(&rows[0], "/figures/roas_dn/counted"), &measure("1.5"));
    assert_eq!(at(&rows[0], "/figures/cpi"), &measure("3"));
    assert_eq!(at(&rows[2], "/figures/earned_d0/counted"), &pending());
    let totals = at(&reply.body, "/totals");
    assert_eq!(at(totals, "/spend_usd"), &measure("700"));
    // (90 + 45) x 7 over the Spend of VN and US only: ZZ has no Cohort.
    assert_eq!(at(totals, "/earned_dn/counted"), &measure("945"));
    assert_eq!(at(totals, "/roas_dn/counted"), &measure("1.5"));
    assert_eq!(
        at(&reply.body, "/delivery_coverage"),
        &json!({"active_days": 7, "missing_days": [], "blocked_by": null})
    );
    db.drop_database().await;
}

#[tokio::test]
async fn days_not_pulled_by_country_are_listed_and_the_others_keep_their_spend() {
    let Some((db, router)) = scenario().await else { return };
    let watermark = |day: &str| {
        format!(
            "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status, \
               last_synced_at) VALUES ('meta', '00000000-0000-4000-8000-000000000a01', '{day}', 0, \
               'delivery_country', 'ok', '2026-12-14T02:15:00Z')"
        )
    };
    run(
        &db.pool,
        &format!(
            "INSERT INTO fact_cohort_country_daily (install_date, campaign_id, app_id, os, country_code, \
               attributed_installs, ad_rev, iap_rev, sub_rev) \
             SELECT day::date, '{C1}', '{APP_A}', 'android', 'NG', 20, '{{\"d0\": \"5\"}}', '{{}}', '{{}}' \
             FROM generate_series('2026-12-01'::date, '2026-12-02'::date, '1 day') AS day"
        ),
    )
    .await;
    let body = json!({"app_ids": [APP_A], "campaign_id": C1, "range": range()});
    let reply = call(&router, "country-report", body.clone()).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let _: AnalyticsCountryReport = reply.contract();
    let ng = at(&reply.body, "/rows/0/figures");
    for field in ["spend_usd", "impressions", "cpm", "ctr", "cpi"] {
        assert_eq!(
            at(ng, &format!("/{field}")),
            &pending(),
            "{field}: no day is pulled by country yet"
        );
    }
    assert_eq!(at(ng, "/roas_d0/counted"), &pending());
    assert_eq!(at(ng, "/installs"), &measure("40"));
    assert_eq!(at(ng, "/earned_d0/counted"), &measure("10"));
    assert_eq!(at(&reply.body, "/totals/spend_usd"), &pending());
    let missing = at(&reply.body, "/delivery_coverage/missing_days").as_array().unwrap();
    assert_eq!(missing.len(), 7, "the Campaign spent on every day of the range");

    run(
        &db.pool,
        &format!(
            "{}; INSERT INTO fact_delivery_country_daily (reporting_date, ad_id, campaign_id, app_id, os, \
               platform_code, country_code, spend_original, original_currency, fx_rate_applied, spend_usd, \
               impressions, link_clicks) \
             VALUES ('2026-12-01', '00000000-0000-4000-8000-000000000e01', '{C1}', '{APP_A}', 'android', 'meta', \
                     'NG', 50, 'USD', 1, 50, 5000, 100); \
             UPDATE ad_accounts SET is_tracked = false WHERE id = '00000000-0000-4000-8000-000000000a01'",
            watermark("2026-12-01")
        ),
    )
    .await;
    let reply = call(&router, "country-report", body.clone()).await;
    let ng = at(&reply.body, "/rows/0/figures");
    assert_eq!(at(ng, "/spend_usd"), &measure("50"), "12-01 is in, 12-02 is not");
    assert_eq!(at(ng, "/installs"), &measure("40"), "Adjust reported both days");
    assert_eq!(at(ng, "/cpi"), &measure("2.5"), "50 over the 20 installs of 12-01");
    assert_eq!(at(ng, "/roas_d0/counted"), &measure("0.1"), "5 over 50, 12-01 alone");
    assert_eq!(at(&reply.body, "/totals/spend_usd"), &measure("50"));
    assert_eq!(
        at(&reply.body, "/delivery_coverage"),
        &json!({
            "active_days": 7,
            "missing_days": ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"],
            "blocked_by": "untracked"
        })
    );

    run(&db.pool, &watermark("2026-12-02")).await;
    let reply = call(&router, "country-report", body).await;
    assert_eq!(
        at(&reply.body, "/rows/0/figures/cpi"),
        &measure("1.25"),
        "12-02 is pulled and Meta placed no Spend in NG that day: 50 over 40 installs"
    );
    db.drop_database().await;
}
