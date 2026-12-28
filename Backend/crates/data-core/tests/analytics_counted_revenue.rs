// The revenue ROAS counts (ADR 0012), read through the campaign detail against a real Postgres. Campaign C3 of App B
// (iOS) spends 300 a day and earns ad 30 + iap 10 a day at d7; the tests give it a Subscription figure and change the
// App's monetization and revenue settings.

mod analytics_support;
mod writer_support;

use analytics_support::*;
use serde_json::{Value, json};

async fn scenario() -> Option<(TestDb, axum::Router)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    run(
        &db.pool,
        &format!(
            "UPDATE fact_cohort_daily SET sub_rev = jsonb_set(sub_rev, '{{d7}}', '\"100\"') \
             WHERE campaign_id = '{C3}'"
        ),
    )
    .await;
    let router = app(db.pool.clone());
    Some((db, router))
}

// C3 is the only Campaign of App B, so the campaign detail, the campaign list and the overview of App B must all say
// the same: each reads the Cohort rows with a query of its own.
async fn c3_roas(router: &axum::Router) -> Value {
    let detail = call(
        router,
        "campaign-detail",
        json!({"app_ids": [APP_A, APP_B], "campaign_id": C3, "range": range(), "cohort_age": "d7"}),
    )
    .await;
    let roas = detail.body["totals"]["roas"].clone();
    let by_roas = call(router, "campaign-list", list_query(&[APP_B], "roas", "desc", 10)).await;
    assert_eq!(by_roas.body["rows"][0]["roas"], roas, "{}", by_roas.body);
    let by_spend = call(router, "campaign-list", list_query(&[APP_B], "spend_usd", "desc", 10)).await;
    assert_eq!(by_spend.body["rows"][0]["roas"], roas, "{}", by_spend.body);
    let overview = call(router, "overview", overview_query(&[APP_B])).await;
    assert_eq!(overview.body["kpis"]["roas"], roas, "{}", overview.body);
    assert_eq!(overview.body["by_platform"][0]["roas"], roas, "{}", overview.body);
    roas
}

async fn set_monetization(db: &TestDb, monetization: &str) {
    run(
        &db.pool,
        &format!("UPDATE apps SET monetization = '{monetization}' WHERE id = '{APP_B}'"),
    )
    .await;
}

#[tokio::test]
async fn an_iaa_app_counts_ad_revenue_only() {
    let Some((db, router)) = scenario().await else { return };
    set_monetization(&db, "iaa").await;
    // 30 / 300
    assert_eq!(c3_roas(&router).await, json!("0.1"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_subscription_app_counts_its_subscriptions_net_of_the_default_ios_fee() {
    let Some((db, router)) = scenario().await else { return };
    // The scenario's App B is a sub App: (30 + 100 x 0.70) / 300
    assert_eq!(c3_roas(&router).await, json!("0.333333"));
    db.drop_database().await;
}

#[tokio::test]
async fn the_store_fee_in_force_on_the_install_day_and_the_tax_in_the_price_are_taken_off() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "INSERT INTO app_store_fees (app_id, stream, effective_from, rate) VALUES \
               ('{APP_B}', 'sub', '2026-01-01', 0.15), ('{APP_B}', 'sub', '2027-01-01', 0.30); \
             INSERT INTO app_revenue_settings (app_id, tax_rate) VALUES ('{APP_B}', 0.0625)"
        ),
    )
    .await;
    // (30 + 100 x 0.85 / 1.0625) / 300
    assert_eq!(c3_roas(&router).await, json!("0.366667"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_store_fee_that_changes_inside_the_range_applies_from_its_install_day_on() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "INSERT INTO app_store_fees (app_id, stream, effective_from, rate) VALUES \
               ('{APP_B}', 'sub', '2026-12-04', 0.15)"
        ),
    )
    .await;
    // Three days at the default 30%, four at 15%: (3 x (30 + 70) + 4 x (30 + 85)) / 2,100
    assert_eq!(c3_roas(&router).await, json!("0.361905"));
    db.drop_database().await;
}

#[tokio::test]
async fn iap_counts_only_once_someone_confirmed_the_revenue_events_are_real_purchases() {
    let Some((db, router)) = scenario().await else { return };
    set_monetization(&db, "hybrid").await;
    // Not verified: ad + sub only, (30 + 70) / 300
    assert_eq!(c3_roas(&router).await, json!("0.333333"));

    run(
        &db.pool,
        &format!(
            "INSERT INTO app_revenue_settings (app_id, iap_verified, price_basis) VALUES ('{APP_B}', true, 'net')"
        ),
    )
    .await;
    // Proceeds already: (30 + 10 + 100) / 300
    assert_eq!(c3_roas(&router).await, json!("0.466667"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_counted_subscription_figure_that_is_not_in_yet_makes_roas_pending() {
    let Some((db, router)) = scenario().await else { return };
    run(
        &db.pool,
        &format!(
            "UPDATE fact_cohort_daily SET sub_rev = sub_rev - 'd7' \
             WHERE campaign_id = '{C3}' AND install_date = '2026-12-02'"
        ),
    )
    .await;
    assert_eq!(c3_roas(&router).await, Value::Null);

    set_monetization(&db, "iaa").await;
    assert_eq!(
        c3_roas(&router).await,
        json!("0.1"),
        "a stream that does not count holds nothing back"
    );
    db.drop_database().await;
}
