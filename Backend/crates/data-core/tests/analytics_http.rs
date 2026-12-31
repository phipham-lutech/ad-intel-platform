// The internal analytics HTTP of data-core against a real Postgres: the token gate, the request checks, the App Scope
// rule (an empty list is no App, never all Apps), and every answer read back through the typed contract.

mod analytics_support;
mod writer_support;

use analytics_support::*;
use axum::http::StatusCode;
use contracts::analytics_campaign_detail_v1::AnalyticsCampaignDetail;
use contracts::analytics_campaign_list_v1::AnalyticsCampaignList;
use contracts::analytics_cohort_curve_v1::AnalyticsCohortCurve;
use contracts::analytics_creative_list_v1::AnalyticsCreativeList;
use contracts::analytics_creative_summary_v1::AnalyticsCreativeSummary;
use contracts::analytics_overview_v1::AnalyticsOverview;
use data_core::http::analytics::{AnalyticsConfig, Availability, connect_pool, unavailable_router};
use serde_json::json;

const ENDPOINTS: [&str; 9] = [
    "overview",
    "campaign-list",
    "campaign-detail",
    "creative-list",
    "creative-summary",
    "cohort-curve",
    "attribute-performance",
    "winning-pattern",
    "creative-cost",
];

async fn scenario() -> Option<(TestDb, axum::Router)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    let router = app(db.pool.clone());
    Some((db, router))
}

#[tokio::test]
async fn every_call_needs_the_internal_token() {
    let Some((db, router)) = scenario().await else { return };
    let body = overview_query(&[APP_A]).to_string();
    for endpoint in ENDPOINTS {
        let path = format!("/internal/analytics/{endpoint}");
        for token in [None, Some("wrong-token-value-here"), Some("")] {
            let reply = send(&router, &path, token, &body).await;
            assert_eq!(reply.status, StatusCode::UNAUTHORIZED, "{endpoint} with {token:?}");
        }
        assert_ne!(
            send(&router, &path, Some(TOKEN), &body).await.status,
            StatusCode::UNAUTHORIZED
        );
    }
    db.drop_database().await;
}

#[tokio::test]
async fn a_body_that_is_not_json_is_a_400_and_one_that_breaks_the_contract_is_a_422() {
    let Some((db, router)) = scenario().await else { return };
    let path = "/internal/analytics/overview";
    assert_eq!(
        send(&router, path, Some(TOKEN), "{not json").await.status,
        StatusCode::BAD_REQUEST
    );

    let mut extra = overview_query(&[APP_A]);
    extra["surprise"] = json!(true);
    assert_eq!(
        call(&router, "overview", extra).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let mut missing = overview_query(&[APP_A]);
    missing.as_object_mut().unwrap().remove("cohort_age");
    assert_eq!(
        call(&router, "overview", missing).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let mut bad_uuid = overview_query(&["not-a-uuid"]);
    bad_uuid["range"] = range();
    let reply = call(&router, "overview", bad_uuid).await;
    assert_eq!(reply.status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(
        reply.body["message"].as_str().unwrap().contains("/app_ids/0"),
        "{}",
        reply.body
    );

    let mut reversed = overview_query(&[APP_A]);
    reversed["range"] = json!({"from": "2026-12-07", "to": "2026-12-01"});
    assert_eq!(
        call(&router, "overview", reversed).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let mut too_wide = overview_query(&[APP_A]);
    too_wide["range"] = json!({"from": "2026-01-01", "to": "2026-12-07"});
    assert_eq!(
        call(&router, "overview", too_wide).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let mut forged = list_query(&[APP_A], "spend_usd", "desc", 10);
    forged["cursor"] = json!("zz");
    assert_eq!(
        call(&router, "campaign-list", forged).await.status,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    db.drop_database().await;
}

#[tokio::test]
async fn an_empty_app_scope_answers_no_rows_and_never_every_app() {
    let Some((db, router)) = scenario().await else { return };

    let overview = call(&router, "overview", overview_query(&[])).await;
    assert_eq!(overview.status, StatusCode::OK);
    let overview: AnalyticsOverview = overview.contract();
    assert_eq!(overview.kpis.spend_usd.as_str(), "0");
    assert!(overview.kpis.attributed_installs.is_none() && overview.kpis.cpi.is_none() && overview.kpis.roas.is_none());
    assert_eq!(overview.kpis.winners.get(), 0);
    assert!(!overview.kpis.mmp_pending);
    assert!(overview.daily.is_empty() && overview.by_platform.is_empty() && overview.label_changes.is_empty());

    let campaigns = call(&router, "campaign-list", list_query(&[], "spend_usd", "desc", 50)).await;
    assert_eq!(campaigns.status, StatusCode::OK);
    let campaigns: AnalyticsCampaignList = campaigns.contract();
    assert!(campaigns.rows.is_empty() && campaigns.next_cursor.is_none());
    assert_eq!(campaigns.total.get(), 0);

    let creatives = call(&router, "creative-list", creative_query(&[], "spend_usd", "desc", 50)).await;
    assert_eq!(creatives.status, StatusCode::OK);
    let creatives: AnalyticsCreativeList = creatives.contract();
    assert!(creatives.rows.is_empty());
    assert_eq!(creatives.total.get(), 0);

    let summary = call(&router, "creative-summary", summary_query(&[])).await;
    assert_eq!(summary.status, StatusCode::OK);
    let summary: AnalyticsCreativeSummary = summary.contract();
    assert_eq!(summary.creatives.get(), 0);
    assert_eq!(summary.ai_attributed.get(), 0);
    assert_eq!(summary.multi_campaign.get(), 0);
    assert!(summary.latest_delivery_date.is_none());

    let detail = call(
        &router,
        "campaign-detail",
        json!({"app_ids": [], "campaign_id": C1, "range": range(), "cohort_age": "d7"}),
    )
    .await;
    assert_eq!(detail.status, StatusCode::NOT_FOUND);

    let curve = call(
        &router,
        "cohort-curve",
        json!({
            "app_ids": [], "level": "campaign", "subject_id": C1, "os": null, "platform_code": null, "range": range()
        }),
    )
    .await;
    assert_eq!(curve.status, StatusCode::OK);
    let curve: AnalyticsCohortCurve = curve.contract();
    assert!(curve.points.is_empty());
    db.drop_database().await;
}

#[tokio::test]
async fn an_app_outside_the_scope_is_never_read() {
    let Some((db, router)) = scenario().await else { return };
    let apps = [APP_A, APP_B];
    let list: AnalyticsCampaignList = call(&router, "campaign-list", list_query(&apps, "spend_usd", "desc", 50))
        .await
        .contract();
    let ids: Vec<String> = list.rows.iter().map(|row| row.campaign_id.to_string()).collect();
    assert!(!ids.contains(&C4.to_owned()), "{ids:?}");
    assert_eq!(list.total.get(), 4);

    let foreign = call(
        &router,
        "campaign-detail",
        json!({"app_ids": apps, "campaign_id": C4, "range": range(), "cohort_age": "d7"}),
    )
    .await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);

    let only_b: AnalyticsCampaignList = call(&router, "campaign-list", list_query(&[APP_B], "spend_usd", "desc", 50))
        .await
        .contract();
    assert_eq!(only_b.rows.len(), 1);
    assert_eq!(only_b.rows[0].campaign_id.as_str(), C3);

    let overview: AnalyticsOverview = call(&router, "overview", overview_query(&[APP_B])).await.contract();
    assert_eq!(overview.kpis.spend_usd.as_str(), "2100");
    let changes: Vec<String> = overview
        .label_changes
        .iter()
        .map(|change| change.subject_id.to_string())
        .collect();
    assert!(
        !changes.contains(&C4.to_owned()),
        "a Label change of a foreign App leaked: {changes:?}"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn the_creative_and_campaign_detail_of_another_app_are_absent() {
    let Some((db, router)) = scenario().await else { return };
    let creatives: AnalyticsCreativeList = call(
        &router,
        "creative-list",
        creative_query(&[APP_B], "spend_usd", "desc", 50),
    )
    .await
    .contract();
    assert!(creatives.rows.is_empty());
    let curve: AnalyticsCohortCurve = call(
        &router,
        "cohort-curve",
        json!({
            "app_ids": [APP_B], "level": "creative", "subject_id": CR1, "os": null, "platform_code": null,
            "range": range()
        }),
    )
    .await
    .contract();
    assert!(curve.points.is_empty());
    let detail = call(
        &router,
        "campaign-detail",
        json!({"app_ids": [APP_B], "campaign_id": C1, "range": range(), "cohort_age": "d7"}),
    )
    .await;
    assert_eq!(detail.status, StatusCode::NOT_FOUND);
    let reply: AnalyticsCampaignDetail = call(
        &router,
        "campaign-detail",
        json!({"app_ids": [APP_A], "campaign_id": C1, "range": range(), "cohort_age": "d7"}),
    )
    .await
    .contract();
    assert_eq!(reply.campaign.campaign_id.as_str(), C1);
    db.drop_database().await;
}

#[tokio::test]
async fn a_body_without_the_json_content_type_keeps_its_415() {
    let Some((db, router)) = scenario().await else { return };
    let request = axum::http::Request::builder()
        .method("POST")
        .uri("/internal/analytics/overview")
        .header(axum::http::header::AUTHORIZATION, format!("Bearer {TOKEN}"))
        .body(axum::body::Body::from(overview_query(&[APP_A]).to_string()))
        .unwrap();
    let response = tower::ServiceExt::oneshot(router.clone(), request).await.unwrap();
    assert_eq!(response.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
    db.drop_database().await;
}

#[tokio::test]
async fn analytics_that_is_not_configured_answers_503_never_404() {
    let router = unavailable_router();
    for endpoint in ENDPOINTS {
        let reply = send(&router, &format!("/internal/analytics/{endpoint}"), Some(TOKEN), "{}").await;
        assert_eq!(reply.status, StatusCode::SERVICE_UNAVAILABLE, "{endpoint}");
    }
}

#[tokio::test]
async fn the_analytics_pool_reads_only_and_stops_a_runaway_query() {
    let Some(url) = database_url() else { return };
    let config = match AnalyticsConfig::from_lookup(|name| match name {
        "DATA_CORE_INTERNAL_TOKEN" => Some(TOKEN.to_owned()),
        "DATABASE_URL" => Some(url.clone()),
        "DATA_CORE_DB_STATEMENT_TIMEOUT_MS" => Some("250".to_owned()),
        _ => None,
    }) {
        Ok(Availability::Ready(config)) => config,
        other => panic!("config is not ready: {other:?}"),
    };
    let pool = connect_pool(&config).unwrap();
    let read_only: String = sqlx::query_scalar("SHOW default_transaction_read_only")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(read_only, "on");
    let plans: String = sqlx::query_scalar("SHOW plan_cache_mode")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        plans, "force_custom_plan",
        "a repeated query must not fall back to a generic plan"
    );
    let write = sqlx::query("CREATE TEMP TABLE analytics_must_not_write (id int)")
        .execute(&pool)
        .await;
    assert!(write.is_err(), "a read-only session must refuse to write");
    let slow = sqlx::query("SELECT pg_sleep(5)").execute(&pool).await;
    let code = slow
        .unwrap_err()
        .into_database_error()
        .and_then(|error| error.code().map(|code| code.to_string()));
    assert_eq!(code.as_deref(), Some("57014"), "the statement timeout cancels it");
}
