// Overview and Cohort curve of the internal analytics HTTP against a real Postgres. The numbers come from the
// scenario of analytics_support, worked out by hand in its header.

mod analytics_support;
mod writer_support;

use analytics_support::*;
use axum::http::StatusCode;
use contracts::analytics_cohort_curve_v1::AnalyticsCohortCurve;
use contracts::analytics_overview_v1::AnalyticsOverview;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;

async fn scenario() -> Option<(TestDb, axum::Router)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    let router = app(db.pool.clone());
    Some((db, router))
}

fn at<'a>(value: &'a Value, pointer: &str) -> &'a Value {
    value
        .pointer(pointer)
        .unwrap_or_else(|| panic!("no {pointer} in {value}"))
}

#[tokio::test]
async fn the_overview_sums_before_it_divides() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "overview", overview_query(&[APP_A])).await;
    let _: AnalyticsOverview = reply.contract();
    let kpis = at(&reply.body, "/kpis");
    // C1 700 + C2 1,400 + C5 350 of Spend; installs C1 350 + C2 770; revenue 910 + 770.
    assert_eq!(kpis["spend_usd"], json!("2450"));
    assert_eq!(kpis["attributed_installs"], json!(1120));
    assert_eq!(kpis["cpi"], json!("2.1875"));
    assert_eq!(kpis["roas"], json!("0.685714"));
    // C1 is the only winner (the Evaluation of 2026-12-10 is after the range and must not count).
    assert_eq!(kpis["winners"], json!(1));
    // Data Trust is Spend weighted over the Campaigns that have one: only C1 does.
    assert_eq!(kpis["data_trust"], json!("91"));
    // C5 has Spend but no Cohort row at all: Adjust has not said anything about it.
    assert_eq!(kpis["mmp_pending"], json!(true));
    db.drop_database().await;
}

// Six queries at once took six of the ten connections of the pool, so the second person to open the page waited for a
// connection until the wait ran out and the page answered 503.
#[tokio::test]
async fn one_overview_never_takes_more_than_two_connections() {
    let Some((db, _)) = scenario().await else { return };
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect_lazy_with((*db.pool.connect_options()).clone());
    let reply = call(&app(pool.clone()), "overview", overview_query(&[APP_A])).await;
    assert_eq!(reply.status, StatusCode::OK);
    assert!(pool.size() <= 2, "one overview opened {} connections", pool.size());
    pool.close().await;
    db.drop_database().await;
}

#[tokio::test]
async fn the_overview_has_a_point_per_day_and_a_split_per_platform() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "overview", overview_query(&[APP_A])).await;
    let daily = at(&reply.body, "/daily").as_array().unwrap();
    assert_eq!(daily.len(), 7);
    assert_eq!(daily[0]["date"], json!("2026-12-01"));
    assert_eq!(daily[0]["spend_usd"], json!("350"));
    assert_eq!(daily[0]["attributed_installs"], json!(160));
    assert_eq!(daily[0]["roas"], json!("0.6"));
    assert_eq!(daily[6]["date"], json!("2026-12-07"));
    assert_eq!(daily[6]["roas"], json!("0.771429"));

    let split = at(&reply.body, "/by_platform").as_array().unwrap();
    assert_eq!(split.len(), 2);
    // Largest Spend first.
    assert_eq!(split[0]["platform_code"], json!("tiktok"));
    assert_eq!(split[0]["spend_usd"], json!("1400"));
    assert_eq!(split[0]["cpi"], json!("1.818182"));
    assert_eq!(split[0]["roas"], json!("0.55"));
    assert_eq!(split[1]["platform_code"], json!("meta"));
    assert_eq!(split[1]["spend_usd"], json!("1050"));
    assert_eq!(split[1]["attributed_installs"], json!(350));
    assert_eq!(split[1]["cpi"], json!("3"));
    assert_eq!(split[1]["roas"], json!("0.866667"));
    db.drop_database().await;
}

#[tokio::test]
async fn label_changes_list_the_scope_newest_first() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "overview", overview_query(&[APP_A])).await;
    let changes = at(&reply.body, "/label_changes").as_array().unwrap();
    assert_eq!(changes.len(), 3, "{changes:?}");
    assert_eq!(changes[0]["subject_name"], json!("Puzzle Meta Winner"));
    assert_eq!(changes[0]["from_label"], json!("candidate"));
    assert_eq!(changes[0]["to_label"], json!("winner"));
    assert_eq!(changes[0]["changed_on"], json!("2026-12-07"));
    assert_eq!(changes[1]["level"], json!("creative"));
    assert_eq!(changes[1]["subject_name"], json!("Static B"));
    assert_eq!(changes[2]["from_label"], Value::Null);
    db.drop_database().await;
}

#[tokio::test]
async fn filters_narrow_the_overview_and_a_pending_install_count_stays_pending() {
    let Some((db, router)) = scenario().await else { return };
    let mut tiktok = overview_query(&[APP_A, APP_B]);
    tiktok["platform_code"] = json!("tiktok");
    let reply = call(&router, "overview", tiktok).await;
    assert_eq!(at(&reply.body, "/kpis/spend_usd"), &json!("1400"));
    assert_eq!(at(&reply.body, "/kpis/mmp_pending"), &json!(false));

    // C3 has one day whose install count is Pending: the total is Pending, not 480.
    let ios = call(&router, "overview", overview_query(&[APP_B])).await;
    assert_eq!(at(&ios.body, "/kpis/spend_usd"), &json!("2100"));
    assert_eq!(at(&ios.body, "/kpis/attributed_installs"), &Value::Null);
    assert_eq!(at(&ios.body, "/kpis/cpi"), &Value::Null);
    assert_eq!(at(&ios.body, "/kpis/roas"), &json!("0.1"));
    assert_eq!(at(&ios.body, "/kpis/mmp_pending"), &json!(true));
    let days = at(&ios.body, "/daily").as_array().unwrap();
    assert_eq!(days[2]["attributed_installs"], Value::Null);
    assert_eq!(days[1]["attributed_installs"], json!(80));

    let mut android = overview_query(&[APP_A, APP_B]);
    android["os"] = json!("ios");
    let only_ios = call(&router, "overview", android).await;
    assert_eq!(at(&only_ios.body, "/kpis/spend_usd"), &json!("2100"));
    db.drop_database().await;
}

// Only a Cohort row the answer sums may move its "data as of": not a SKAN row, and not one of another Ad Platform.
#[tokio::test]
async fn data_as_of_is_the_newest_write_that_feeds_the_answer() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        "UPDATE agg_campaign_daily SET updated_at = '2026-12-08T00:00:00Z'",
    )
    .await;
    run(
        &db.pool,
        "UPDATE fact_cohort_daily SET observed_at = '2026-12-08T01:00:00Z'",
    )
    .await;
    run(
        &db.pool,
        "UPDATE fact_cohort_daily f SET observed_at = '2026-12-08T05:00:00Z' FROM campaigns c \
         WHERE c.id = f.campaign_id AND c.platform_code = 'tiktok' AND f.install_date = '2026-12-03'",
    )
    .await;
    run(
        &db.pool,
        "INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, is_skan, observed_at) \
         SELECT DISTINCT ON (c.platform_code) '2026-12-03'::date, f.campaign_id, f.app_id, f.os, true, \
                '2026-12-09T00:00:00Z'::timestamptz \
         FROM fact_cohort_daily f JOIN campaigns c ON c.id = f.campaign_id ORDER BY c.platform_code, f.campaign_id",
    )
    .await;

    let every = call(&router, "overview", overview_query(&[APP_A])).await;
    assert_eq!(at(&every.body, "/data_as_of"), &json!("2026-12-08T05:00:00.000Z"));
    let mut meta = overview_query(&[APP_A]);
    meta["platform_code"] = json!("meta");
    let meta = call(&router, "overview", meta).await;
    assert_eq!(at(&meta.body, "/data_as_of"), &json!("2026-12-08T01:00:00.000Z"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_range_without_delivery_is_zero_spend_and_no_metrics() {
    let Some((db, router)) = scenario().await else { return };
    let mut quiet = overview_query(&[APP_A]);
    quiet["range"] = json!({"from": "2026-11-01", "to": "2026-11-07"});
    let reply = call(&router, "overview", quiet).await;
    let _: AnalyticsOverview = reply.contract();
    assert_eq!(at(&reply.body, "/kpis/spend_usd"), &json!("0"));
    assert_eq!(at(&reply.body, "/kpis/attributed_installs"), &Value::Null);
    assert_eq!(at(&reply.body, "/kpis/mmp_pending"), &json!(false));
    assert!(at(&reply.body, "/daily").as_array().unwrap().is_empty());
    db.drop_database().await;
}

fn curve_query(level: &str, subject: &str) -> Value {
    json!({
        "app_ids": [APP_A], "level": level, "subject_id": subject, "os": null, "platform_code": null,
        "range": range()
    })
}

#[tokio::test]
async fn the_campaign_curve_has_six_ages_with_pending_revenue_left_null() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "cohort-curve", curve_query("campaign", C1)).await;
    let curve: AnalyticsCohortCurve = reply.contract();
    assert_eq!(curve.points.len(), 6);
    let points = at(&reply.body, "/points").as_array().unwrap();
    let ages: Vec<&str> = points
        .iter()
        .map(|point| point["cohort_age"].as_str().unwrap())
        .collect();
    assert_eq!(ages, ["d0", "d1", "d3", "d7", "d14", "d30"]);
    for point in points {
        assert_eq!(point["spend_usd"], json!("700"));
        assert_eq!(point["attributed_installs"], json!(350));
    }
    // Revenue exists at d7 only: ad 910, iap 280, sub 0. ROAS and LTV count ad only; total_rev is the gross sum.
    let d7 = &points[3];
    assert_eq!(d7["ad_rev"], json!("910"));
    assert_eq!(d7["iap_rev"], json!("280"));
    assert_eq!(d7["sub_rev"], json!("0"));
    assert_eq!(d7["total_rev"], json!("1190"));
    assert_eq!(d7["roas"], json!("1.3"));
    assert_eq!(d7["ltv"], json!("2.6"));
    for pending in [&points[0], &points[1], &points[2], &points[4], &points[5]] {
        assert_eq!(pending["total_rev"], Value::Null);
        assert_eq!(pending["roas"], Value::Null);
        assert_eq!(pending["ltv"], Value::Null);
    }
    // Newest install day 2026-12-07, today 2026-12-14: d0, d1 and d3 are over, d7 ends today.
    let matured: Vec<bool> = points.iter().map(|point| point["matured"].as_bool().unwrap()).collect();
    assert_eq!(matured, [true, true, true, false, false, false]);
    db.drop_database().await;
}

#[tokio::test]
async fn the_creative_curve_leaves_out_installs_adjust_did_not_break_down() {
    let Some((db, router)) = scenario().await else { return };
    let creative = call(&router, "cohort-curve", curve_query("creative", CR2)).await;
    let _: AnalyticsCohortCurve = creative.contract();
    let d7 = at(&creative.body, "/points/3");
    // CR2 owns 100 of the 110 installs a day of C2; the other 10 have no Creative.
    assert_eq!(d7["attributed_installs"], json!(700));
    assert_eq!(d7["total_rev"], json!("700"));
    assert_eq!(d7["spend_usd"], json!("1400"));
    assert_eq!(d7["roas"], json!("0.5"));
    assert_eq!(d7["ltv"], json!("1"));

    let campaign = call(&router, "cohort-curve", curve_query("campaign", C2)).await;
    let d7 = at(&campaign.body, "/points/3");
    assert_eq!(d7["attributed_installs"], json!(770));
    assert_eq!(d7["roas"], json!("0.55"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_subject_with_no_data_has_no_points_and_a_platform_filter_applies() {
    let Some((db, router)) = scenario().await else { return };
    let unknown = call(
        &router,
        "cohort-curve",
        curve_query("campaign", "00000000-0000-4000-8000-0000000000ff"),
    )
    .await;
    assert_eq!(at(&unknown.body, "/points").as_array().unwrap().len(), 0);

    let mut other_platform = curve_query("creative", CR1);
    other_platform["platform_code"] = json!("tiktok");
    let reply = call(&router, "cohort-curve", other_platform).await;
    // CR1 only ran on Meta: a TikTok curve of it has nothing to show.
    assert_eq!(at(&reply.body, "/points").as_array().unwrap().len(), 0);

    let pending = call(&router, "cohort-curve", curve_query("campaign", C5)).await;
    let points = at(&pending.body, "/points").as_array().unwrap();
    assert_eq!(points.len(), 6);
    assert_eq!(points[3]["spend_usd"], json!("350"));
    assert_eq!(points[3]["attributed_installs"], Value::Null);
    assert_eq!(points[3]["total_rev"], Value::Null);
    assert_eq!(points[3]["matured"], json!(false));
    db.drop_database().await;
}
