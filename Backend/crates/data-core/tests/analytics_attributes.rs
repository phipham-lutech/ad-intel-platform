// Attribute Performance and Winning Pattern of the internal analytics HTTP against a real Postgres: the units of the
// Creative list grouped by trusted Creative Attribute value, the unknown group, ROAS over the units with Cohort rows,
// Hook Rate for one Ad Platform only, and the Top Creatives of one App.

mod analytics_support;
mod writer_support;

use analytics_support::*;
use axum::http::StatusCode;
use contracts::analytics_attribute_performance_v1::AnalyticsAttributePerformance;
use contracts::analytics_winning_pattern_v1::AnalyticsWinningPattern;
use serde_json::{Value, json};

const CR4: &str = "00000000-0000-4000-8000-0000000000d4";
const CR5: &str = "00000000-0000-4000-8000-0000000000d5";
const CR6: &str = "00000000-0000-4000-8000-0000000000d6";
const CR7: &str = "00000000-0000-4000-8000-0000000000d7";
const CR8: &str = "00000000-0000-4000-8000-0000000000d8";
const CR9: &str = "00000000-0000-4000-8000-0000000000d9";

async fn scenario() -> Option<(TestDb, axum::Router)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    let router = app(db.pool.clone());
    Some((db, router))
}

fn performance_query(apps: &[&str], platform: Option<&str>, attribute: Option<&str>) -> Value {
    json!({
        "app_ids": apps, "os": null, "platform_code": platform, "range": range(), "cohort_age": "d7",
        "attribute": attribute
    })
}

fn row<'a>(reply: &'a Reply, attribute: &str, value: &str) -> &'a Value {
    reply.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["attribute"] == json!(attribute) && row["value"] == json!(value))
        .unwrap_or_else(|| panic!("no row {attribute}={value}"))
}

fn values(reply: &Reply, attribute: &str) -> Vec<String> {
    reply.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["attribute"] == json!(attribute))
        .map(|row| row["value"].as_str().unwrap().to_owned())
        .collect()
}

fn measure(value: &str) -> Value {
    json!({"value": value, "pending": false})
}

// CR1 (Meta, video, Cohorts with ROAS 1.3) is ugc and question; CR2 (TikTok, image, ROAS 0.5) is static; CR3 (Meta,
// image, no Cohort row) has no Attribute, and the ai value shock of CR1 is not trusted.
#[tokio::test]
async fn every_attribute_splits_the_scope_into_its_values_and_unknown() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(
        &router,
        "attribute-performance",
        performance_query(&[APP_A], None, None),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
    let _: AnalyticsAttributePerformance = reply.contract();

    let total = &reply.body["total"];
    assert_eq!(total["creatives"], json!(3));
    assert_eq!(total["spend_usd"], json!("2310"));
    assert_eq!(total["spend_share"], json!("1"));
    assert_eq!(total["attributed_installs"], json!({"value": "1050", "pending": false}));
    assert_eq!(
        total["roas"],
        measure("0.766667"),
        "1610 over the 2100 of the units with Cohort rows"
    );
    assert_eq!(total["roas_coverage"], measure("0.909091"));
    assert_eq!(total["hook_rate"], Value::Null, "Hook Rate needs one Ad Platform");

    assert_eq!(values(&reply, "format"), ["static", "ugc", "unknown"]);
    assert_eq!(values(&reply, "hook_type"), ["unknown", "question"]);
    assert_eq!(values(&reply, "proof"), ["unknown"]);

    let ugc = row(&reply, "format", "ugc");
    assert_eq!(ugc["creatives"], json!(1));
    assert_eq!(ugc["spend_usd"], json!("700"));
    assert_eq!(ugc["spend_share"], json!("0.30303"));
    assert_eq!(ugc["impressions"], json!(140_000));
    assert_eq!(ugc["ctr"], measure("0.02"));
    assert_eq!(ugc["cpm"], measure("5"));
    assert_eq!(ugc["cpi"], measure("2"));
    assert_eq!(ugc["ipm"], measure("2.5"));
    assert_eq!(ugc["roas"], measure("1.3"));
    assert_eq!(ugc["roas_coverage"], measure("1"));

    let unknown = row(&reply, "format", "unknown");
    assert_eq!(unknown["spend_usd"], json!("210"));
    assert_eq!(unknown["roas"], json!({"value": null, "pending": true}));
    assert_eq!(unknown["roas_coverage"], measure("0"));
    db.drop_database().await;
}

#[tokio::test]
async fn hook_rate_is_answered_for_one_ad_platform_and_an_attribute_filter_keeps_its_rows() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(
        &router,
        "attribute-performance",
        performance_query(&[APP_A], Some("meta"), Some("format")),
    )
    .await;
    let _: AnalyticsAttributePerformance = reply.contract();
    assert_eq!(reply.body["total"]["spend_usd"], json!("910"));
    assert_eq!(
        reply.body["total"]["hook_rate"],
        measure("30"),
        "CR1's video only: the image CR3 is out"
    );
    assert_eq!(values(&reply, "format"), ["ugc", "unknown"]);
    assert!(values(&reply, "hook_type").is_empty());
    assert_eq!(
        row(&reply, "format", "unknown")["hook_rate"],
        json!({"value": null, "pending": false})
    );
    db.drop_database().await;
}

#[tokio::test]
async fn an_empty_app_scope_has_no_rows() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "attribute-performance", performance_query(&[], None, None)).await;
    let answer: AnalyticsAttributePerformance = reply.contract();
    assert!(answer.rows.is_empty());
    assert_eq!(reply.body["total"]["spend_usd"], json!("0"));
    assert_eq!(reply.body["total"]["spend_share"], Value::Null);
    db.drop_database().await;
}

fn pattern_query(apps: &[&str], app: &str, ranking: &str, platform: Option<&str>) -> Value {
    json!({
        "app_ids": apps, "app_id": app, "platform_code": platform, "range": range(), "cohort_age": "d7",
        "ranking": ranking, "min_spend_usd": "100"
    })
}

#[tokio::test]
async fn winning_pattern_needs_the_app_in_scope_eight_candidates_and_one_platform_for_hook_rate() {
    let Some((db, router)) = scenario().await else { return };
    let foreign = call(&router, "winning-pattern", pattern_query(&[APP_B], APP_A, "roas", None)).await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);

    let few = call(&router, "winning-pattern", pattern_query(&[APP_A], APP_A, "roas", None)).await;
    let answer: AnalyticsWinningPattern = few.contract();
    assert_eq!(few.body["status"], json!("insufficient"));
    assert_eq!(few.body["reason"], json!("too_few_candidates"));
    assert_eq!(answer.candidates.get(), 2, "CR3 has no ROAS yet");
    assert!(answer.attributes.is_empty() && answer.top_creatives.is_empty());

    let hook = call(
        &router,
        "winning-pattern",
        pattern_query(&[APP_A], APP_A, "hook_rate", None),
    )
    .await;
    let _: AnalyticsWinningPattern = hook.contract();
    assert_eq!(hook.body["reason"], json!("hook_rate_needs_one_platform"));
    db.drop_database().await;
}

async fn seed_more_creatives(db: &TestDb) {
    run(
        &db.pool,
        &format!(
            "INSERT INTO creatives (id, display_name) VALUES ('{CR4}', 'D4'), ('{CR5}', 'D5'), ('{CR6}', 'D6'), \
               ('{CR7}', 'D7'), ('{CR8}', 'D8'), ('{CR9}', 'D9'); \
             INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence) VALUES \
               ('{CR2}', 'hook_type', 'manual', 'question', 1), \
               ('{CR1}', 'hook_seconds', 'enrichment', '1.5', 0.95), \
               ('{CR2}', 'hook_seconds', 'enrichment', '2.5', 0.95), \
               ('{CR4}', 'format', 'manual', 'static', 1), ('{CR4}', 'hook_type', 'manual', 'question', 1), \
               ('{CR4}', 'hook_seconds', 'manual', '4', 1), \
               ('{CR5}', 'format', 'enrichment', 'static', 0.95), ('{CR6}', 'format', 'manual', 'ugc', 1), \
               ('{CR7}', 'format', 'ai', 'ugc', 0.5);"
        ),
    )
    .await;
    for (creative, spend) in [
        (CR4, "50"),
        (CR5, "40"),
        (CR6, "30"),
        (CR7, "20"),
        (CR8, "15"),
        (CR9, "12"),
    ] {
        seed_creative_daily(
            &db.pool,
            &CreativeDaily {
                creative,
                app: APP_A,
                os: "android",
                platform: "meta",
                spend,
                impressions: 1_000,
                clicks: 10,
                ct: None,
                hooks: None,
            },
        )
        .await;
    }
}

// By Spend over the 7 days: CR2 1400, CR1 700, CR4 350, CR5 280, CR3 and CR6 210, CR7 140, CR8 105; CR9 spent 84,
// under the minimum. Eight candidates, so the Top Creatives are CR2 and CR1.
#[tokio::test]
async fn winning_pattern_compares_the_top_quarter_with_every_candidate() {
    let Some((db, router)) = scenario().await else { return };
    seed_more_creatives(&db).await;
    let reply = call(
        &router,
        "winning-pattern",
        pattern_query(&[APP_A], APP_A, "spend", None),
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK);
    let answer: AnalyticsWinningPattern = reply.contract();
    assert_eq!(reply.body["status"], json!("ready"));
    assert_eq!((answer.candidates.get(), answer.top_n.get()), (8, 2));

    let attribute = |name: &str| {
        reply.body["attributes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|found| found["attribute"] == json!(name))
            .unwrap()
            .clone()
    };
    let hook = attribute("hook_type");
    assert_eq!(hook["typical"], json!("question"));
    assert_eq!(
        hook["values"][0],
        json!({
            "value": "question", "top_count": 2, "all_count": 3, "top_share": "1", "all_share": "0.375",
            "index": "2.666667", "spend_usd": "2100", "roas": measure("0.766667")
        })
    );
    let format = attribute("format");
    assert_eq!(
        format["typical"],
        Value::Null,
        "one Top Creative per value is not a pattern"
    );
    let format_values: Vec<&str> = format["values"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value["value"].as_str().unwrap())
        .collect();
    assert_eq!(
        format_values,
        ["ugc", "static", "unknown"],
        "1/2 each: ugc has the higher index"
    );

    assert_eq!(
        reply.body["hook_timing"],
        json!({
            "top": {"creatives": 2, "p25": "1.75", "median": "2", "p75": "2.25"},
            "all": {"creatives": 3, "p25": "2", "median": "2.5", "p75": "3.25"}
        })
    );
    let top = reply.body["top_creatives"].as_array().unwrap();
    assert_eq!(top.len(), 2);
    assert_eq!(top[0]["creative_id"], json!(CR2));
    assert_eq!(top[0]["display_name"], json!("Static B"));
    assert_eq!(top[0]["thumbnail_url"], Value::Null);
    assert_eq!(top[0]["metric"], json!("1400"));
    assert_eq!(top[1]["creative_id"], json!(CR1));
    assert_eq!(top[1]["thumbnail_url"], json!("https://cdn.example.com/cr1.jpg"));
    assert_eq!(top[1]["roas"], measure("1.3"));
    db.drop_database().await;
}
