// Campaign detail of the internal analytics HTTP against a real Postgres: header, latest Evaluation with its Gates and
// component percentiles, totals, Cohort curve, daily trend with Velocity and Acceleration, and the child Creatives.

mod analytics_support;
mod writer_support;

use analytics_support::*;
use axum::http::StatusCode;
use contracts::analytics_campaign_detail_v1::AnalyticsCampaignDetail;
use serde_json::{Value, json};

async fn scenario() -> Option<(TestDb, axum::Router)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    let router = app(db.pool.clone());
    Some((db, router))
}

fn query(campaign: &str) -> Value {
    json!({"app_ids": [APP_A, APP_B], "campaign_id": campaign, "range": range(), "cohort_age": "d7"})
}

fn at<'a>(value: &'a Value, pointer: &str) -> &'a Value {
    value
        .pointer(pointer)
        .unwrap_or_else(|| panic!("no {pointer} in {value}"))
}

#[tokio::test]
async fn the_detail_of_a_winner_has_header_evaluation_gates_and_components() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "campaign-detail", query(C1)).await;
    assert_eq!(reply.status, StatusCode::OK);
    let _: AnalyticsCampaignDetail = reply.contract();
    let body = &reply.body;

    assert_eq!(at(body, "/campaign/name"), &json!("Puzzle Meta Winner"));
    assert_eq!(at(body, "/campaign/platform_code"), &json!("meta"));
    assert_eq!(at(body, "/campaign/app_id"), &json!(APP_A));
    assert_eq!(at(body, "/campaign/os"), &json!("android"));
    assert_eq!(at(body, "/campaign/status"), &json!("ACTIVE"));

    // The Evaluation of 2026-12-07; the one of 2026-12-10 is after the range.
    assert_eq!(at(body, "/evaluation/eval_date"), &json!("2026-12-07"));
    assert_eq!(at(body, "/evaluation/formula_version_id"), &json!(FORMULA_A));
    assert_eq!(at(body, "/evaluation/label"), &json!("winner"));
    assert_eq!(at(body, "/evaluation/score"), &json!("82.5"));
    assert_eq!(at(body, "/evaluation/cohort_age"), &json!("d7"));
    assert_eq!(at(body, "/evaluation/peer_size"), &json!(9));
    assert_eq!(at(body, "/evaluation/data_trust"), &json!("91"));
    assert_eq!(at(body, "/evaluation/platform_only"), &json!(false));
    assert_eq!(
        at(body, "/evaluation/components"),
        &json!({"s_rev": "90", "s_acq": "80", "s_conv": "70.5", "s_ret": null, "s_stab": "85", "s_trust": "91"})
    );

    let gates = at(body, "/evaluation/gates").as_array().unwrap();
    let codes: Vec<&str> = gates.iter().map(|gate| gate["gate"].as_str().unwrap()).collect();
    assert_eq!(codes, ["G1", "G2", "G3", "G4", "G5"]);
    // What each Gate saw, against the thresholds of the Formula Version (7 days, 500 USD, 300 installs).
    assert_eq!(
        (gates[0]["observed"].clone(), gates[0]["threshold"].clone()),
        (json!("7"), json!("7"))
    );
    assert_eq!(
        (gates[1]["observed"].clone(), gates[1]["threshold"].clone()),
        (json!("700"), json!("500"))
    );
    assert_eq!(
        (gates[2]["observed"].clone(), gates[2]["threshold"].clone()),
        (json!("350"), json!("300"))
    );
    assert_eq!(
        (gates[3]["observed"].clone(), gates[3]["threshold"].clone()),
        (json!("91"), json!("82"))
    );
    assert_eq!(
        (gates[4]["observed"].clone(), gates[4]["threshold"].clone()),
        (Value::Null, json!("68"))
    );
    assert!(gates.iter().all(|gate| gate["passed"] == json!(true)));
    db.drop_database().await;
}

#[tokio::test]
async fn totals_divide_the_summed_numerators_and_denominators() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "campaign-detail", query(C1)).await;
    let totals = at(&reply.body, "/totals");
    assert_eq!(totals["spend_usd"], json!("700"));
    assert_eq!(totals["impressions"], json!(140000));
    assert_eq!(totals["link_clicks"], json!(2800));
    assert_eq!(totals["attributed_installs"], json!(350));
    assert_eq!(totals["cpm"], json!("5"));
    assert_eq!(totals["link_ctr"], json!("2"));
    assert_eq!(totals["cpc"], json!("0.25"));
    assert_eq!(totals["ipm"], json!("2.5"));
    assert_eq!(totals["cpi"], json!("2"));
    assert_eq!(totals["roas"], json!("1.3"));
    assert_eq!(totals["mmp_pending"], json!(false));
    db.drop_database().await;
}

#[tokio::test]
async fn the_trend_has_velocity_and_acceleration_that_start_after_the_first_days() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "campaign-detail", query(C1)).await;
    let trend = at(&reply.body, "/trend").as_array().unwrap();
    assert_eq!(trend.len(), 7);
    let roas: Vec<&Value> = trend.iter().map(|point| &point["roas"]).collect();
    assert_eq!(
        roas,
        [
            &json!("1"),
            &json!("1.1"),
            &json!("1.2"),
            &json!("1.3"),
            &json!("1.4"),
            &json!("1.5"),
            &json!("1.6")
        ]
    );
    // ROAS rises 0.1 a day: Velocity needs a previous day, Acceleration needs two.
    assert_eq!(trend[0]["roas_velocity"], Value::Null);
    assert_eq!(trend[1]["roas_velocity"], json!("0.1"));
    assert_eq!(trend[6]["roas_velocity"], json!("0.1"));
    assert_eq!(trend[0]["roas_acceleration"], Value::Null);
    assert_eq!(trend[1]["roas_acceleration"], Value::Null);
    assert_eq!(trend[2]["roas_acceleration"], json!("0"));
    // IPM is 2.5 every day.
    assert_eq!(trend[3]["ipm"], json!("2.5"));
    assert_eq!(trend[0]["ipm_velocity"], Value::Null);
    assert_eq!(trend[3]["ipm_velocity"], json!("0"));
    assert_eq!(trend[3]["ipm_acceleration"], json!("0"));
    assert_eq!(trend[0]["date"], json!("2026-12-01"));
    assert_eq!(trend[0]["spend_usd"], json!("100"));
    db.drop_database().await;
}

#[tokio::test]
async fn velocity_does_not_bridge_a_day_without_delivery() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!("DELETE FROM agg_campaign_daily WHERE campaign_id = '{C1}' AND reporting_date = '2026-12-04'"),
    )
    .await;
    let reply = call(&router, "campaign-detail", query(C1)).await;
    let _: AnalyticsCampaignDetail = reply.contract();
    let trend = at(&reply.body, "/trend").as_array().unwrap();
    assert_eq!(trend.len(), 6, "a day without Delivery has no point");
    let dates: Vec<&str> = trend.iter().map(|point| point["date"].as_str().unwrap()).collect();
    assert_eq!(
        dates,
        [
            "2026-12-01",
            "2026-12-02",
            "2026-12-03",
            "2026-12-05",
            "2026-12-06",
            "2026-12-07"
        ]
    );
    // 12-05 follows the missing day: no Velocity, and no Acceleration for the day after it either.
    assert_eq!(trend[3]["roas_velocity"], Value::Null);
    assert_eq!(trend[4]["roas_velocity"], json!("0.1"));
    assert_eq!(trend[4]["roas_acceleration"], Value::Null);
    assert_eq!(trend[5]["roas_acceleration"], json!("0"));
    db.drop_database().await;
}

#[tokio::test]
async fn the_curve_and_the_child_creatives_belong_to_the_campaign() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "campaign-detail", query(C1)).await;
    let curve = at(&reply.body, "/cohort_curve").as_array().unwrap();
    assert_eq!(curve.len(), 6);
    assert_eq!(curve[3]["cohort_age"], json!("d7"));
    assert_eq!(curve[3]["ad_rev"], json!("910"));
    assert_eq!(curve[3]["total_rev"], json!("1190"));
    assert_eq!(curve[3]["roas"], json!("1.3"));
    assert_eq!(curve[0]["total_rev"], Value::Null);

    // Ad 1 shows CR1 (70 of the 100 a day), Ad 2 shows CR3 (30): per Campaign, from the hourly facts.
    let creatives = at(&reply.body, "/creatives").as_array().unwrap();
    assert_eq!(creatives.len(), 2);
    assert_eq!(creatives[0]["creative_id"], json!(CR1));
    assert_eq!(creatives[0]["display_name"], json!("UGC hook A"));
    assert_eq!(creatives[0]["spend_usd"], json!("490"));
    assert_eq!(creatives[0]["score"], json!("80"));
    assert_eq!(creatives[0]["label"], json!("winner"));
    assert_eq!(creatives[1]["creative_id"], json!(CR3));
    assert_eq!(creatives[1]["spend_usd"], json!("210"));
    assert_eq!(creatives[1]["label"], json!("candidate"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_campaign_still_learning_has_no_score_and_failed_gates() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "campaign-detail", query(C2)).await;
    let _: AnalyticsCampaignDetail = reply.contract();
    assert_eq!(at(&reply.body, "/evaluation/label"), &json!("learning"));
    assert_eq!(at(&reply.body, "/evaluation/score"), &Value::Null);
    assert_eq!(at(&reply.body, "/evaluation/components/s_rev"), &Value::Null);
    let gates = at(&reply.body, "/evaluation/gates").as_array().unwrap();
    assert_eq!(gates[0]["passed"], json!(false));
    assert_eq!(gates[3]["passed"], json!(false));
    assert_eq!(at(&reply.body, "/evaluation/peer_size"), &json!(3));
    // C2 belongs to App A, whose Formula Version asks 500 USD.
    assert_eq!(gates[1]["threshold"], json!("500"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_campaign_without_adjust_data_or_evaluation_is_pending_not_zero() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "campaign-detail", query(C5)).await;
    let _: AnalyticsCampaignDetail = reply.contract();
    assert_eq!(at(&reply.body, "/evaluation"), &Value::Null);
    assert_eq!(at(&reply.body, "/totals/spend_usd"), &json!("350"));
    assert_eq!(at(&reply.body, "/totals/attributed_installs"), &Value::Null);
    assert_eq!(at(&reply.body, "/totals/cpi"), &Value::Null);
    assert_eq!(at(&reply.body, "/totals/roas"), &Value::Null);
    assert_eq!(at(&reply.body, "/totals/mmp_pending"), &json!(true));
    assert_eq!(at(&reply.body, "/creatives").as_array().unwrap().len(), 0);
    db.drop_database().await;
}

#[tokio::test]
async fn a_known_campaign_with_no_delivery_in_range_is_an_empty_detail_not_a_404() {
    let Some((db, router)) = scenario().await else { return };
    let mut quiet = query(C1);
    quiet["range"] = json!({"from": "2026-11-01", "to": "2026-11-07"});
    let reply = call(&router, "campaign-detail", quiet).await;
    assert_eq!(reply.status, StatusCode::OK);
    let _: AnalyticsCampaignDetail = reply.contract();
    assert_eq!(at(&reply.body, "/totals/spend_usd"), &json!("0"));
    assert_eq!(at(&reply.body, "/totals/attributed_installs"), &Value::Null);
    assert_eq!(at(&reply.body, "/totals/mmp_pending"), &json!(false));
    assert_eq!(at(&reply.body, "/evaluation"), &Value::Null);
    assert!(at(&reply.body, "/trend").as_array().unwrap().is_empty());
    assert!(at(&reply.body, "/cohort_curve").as_array().unwrap().is_empty());

    let unknown = call(
        &router,
        "campaign-detail",
        query("00000000-0000-4000-8000-0000000000ff"),
    )
    .await;
    assert_eq!(unknown.status, StatusCode::NOT_FOUND);
    db.drop_database().await;
}

// Gates G1-G3 show what the Evaluation job measured: the lookback of cohort_max_window_days up to the eval date, and only
// days with Spend as active days. Days before the lookback and a day with impressions but no Spend change nothing.
#[tokio::test]
async fn gate_observed_values_use_the_lookback_and_the_spend_days_of_the_evaluation_job() {
    let Some((db, _)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "SELECT ensure_fact_partitions('2026-09-01', '2026-10-31'); \
             INSERT INTO agg_campaign_daily (reporting_date, campaign_id, app_id, os, platform_code, spend_usd, \
               impressions, link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views) VALUES \
               ('2026-09-01', '{C1}', '{APP_A}', 'android', 'meta', 1000, 5000, 10, 10, 1, 1, 1), \
               ('2026-11-30', '{C1}', '{APP_A}', 'android', 'meta', 0, 500, 0, 0, 0, 0, 0); \
             INSERT INTO fact_cohort_daily (install_date, campaign_id, creative_id, app_id, os, attributed_installs, \
               ad_rev, iap_rev, sub_rev) VALUES \
               ('2026-09-01', '{C1}', NULL, '{APP_A}', 'android', 999, '{{}}', '{{}}', '{{}}');"
        ),
    )
    .await;
    let observed = |reply: &Reply| -> Vec<Value> {
        at(&reply.body, "/evaluation/gates")
            .as_array()
            .unwrap()
            .iter()
            .take(3)
            .map(|gate| gate["observed"].clone())
            .collect()
    };
    let default_lookback = call(&app(db.pool.clone()), "campaign-detail", query(C1)).await;
    assert_eq!(observed(&default_lookback), [json!("7"), json!("700"), json!("350")]);

    // A lookback of 3 days ends on the eval date 2026-12-07: 2026-12-05..07.
    let short_lookback = call(&app_with_lookback(db.pool.clone(), 3), "campaign-detail", query(C1)).await;
    assert_eq!(observed(&short_lookback), [json!("3"), json!("300"), json!("150")]);
    db.drop_database().await;
}
