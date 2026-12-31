// Creative Cost of the internal analytics HTTP against a real Postgres: one Ad Platform at a time, the platform CPI of
// the App as the level, the verdict of each kind of Creative, and only thumbnails whose URL still works.

mod analytics_support;
mod writer_support;

use analytics_support::*;
use axum::http::StatusCode;
use contracts::analytics_creative_cost_v1::AnalyticsCreativeCost;
use serde_json::{Value, json};

const APP_C: &str = "00000000-0000-4000-8000-0000000000a9";

fn query(apps: &[&str], app: &str, platform: Option<&str>, min_spend: &str) -> Value {
    json!({
        "app_ids": apps, "app_id": app, "platform_code": platform, "range": range(), "min_spend_usd": min_spend
    })
}

fn creative(number: usize) -> String {
    format!("00000000-0000-4000-8000-0000000001{number:02}")
}

fn measure(value: &str) -> Value {
    json!({"value": value, "pending": false})
}

async fn scenario() -> Option<(TestDb, axum::Router)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    let router = app(db.pool.clone());
    Some((db, router))
}

// Daily Spend and installs of ten Meta Creatives of APP_C: 1 to 5 are ugc with a CPI of 0.5, 6 to 10 static at 2. The
// eleventh spent 7 USD in all and the twelfth ran on TikTok.
async fn seed_kinds(db: &TestDb) {
    run(
        &db.pool,
        &format!(
            "INSERT INTO apps (id, store_id, os, name, monetization) \
             VALUES ('{APP_C}', 'com.example.kinds', 'android', 'Kinds', 'iaa')"
        ),
    )
    .await;
    for number in 1..=12 {
        let id = creative(number);
        let format = if number <= 5 { "ugc" } else { "static" };
        run(
            &db.pool,
            &format!(
                "INSERT INTO creatives (id, display_name) VALUES ('{id}', 'Kind {number}'); \
                 INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence) \
                 VALUES ('{id}', 'format', 'manual', '{format}', 1), ('{id}', 'hook_type', 'ai', 'shock', 0.6);"
            ),
        )
        .await;
        let (platform, spend, installs) = match number {
            1..=5 => ("meta", "10", 20),
            6..=10 => ("meta", "10", 5),
            11 => ("meta", "1", 100),
            _ => ("tiktok", "50", 100),
        };
        seed_creative_daily(
            &db.pool,
            &CreativeDaily {
                creative: &id,
                app: APP_C,
                os: "android",
                platform,
                spend,
                impressions: 1_000,
                clicks: 10,
                ct: Some(installs),
                hooks: None,
            },
        )
        .await;
    }
    run(&db.pool, "UPDATE agg_creative_daily SET view_through_installs = 0").await;
    // oe is the expiry in hexadecimal seconds: 2026-12-13 and 2026-12-15, around the test clock of 2026-12-14.
    let media = [
        (1, "https://scontent.example.com/dead.jpg?oe=6B1DE000"),
        (2, "https://scontent.example.com/live.jpg?oe=6B208300"),
        (3, "https://cdn.example.com/plain.jpg"),
    ];
    for (number, url) in media {
        run(
            &db.pool,
            &format!(
                "INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, thumbnail_url, creative_id) \
                 VALUES ('meta', '00000000-0000-4000-8000-000000000a01', 'kind{number}', 'video', '{url}', '{}')",
                creative(number)
            ),
        )
        .await;
    }
}

#[tokio::test]
async fn kinds_are_compared_with_the_platform_cpi_of_the_app() {
    let Some((db, router)) = scenario().await else { return };
    seed_kinds(&db).await;
    let reply = call(&router, "creative-cost", query(&[APP_C], APP_C, None, "20")).await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    let _: AnalyticsCreativeCost = reply.contract();

    assert_eq!(reply.body["platform_code"], json!("meta"), "the most Spend");
    assert_eq!(
        reply.body["platforms"],
        json!([{"platform_code": "meta", "spend_usd": "707"}, {"platform_code": "tiktok", "spend_usd": "350"}])
    );
    // 707 USD over 7 x (100 + 25 + 100) installs; the Creative under 20 USD counts here and nowhere else.
    assert_eq!(
        reply.body["total"],
        json!({"spend_usd": "707", "installs": measure("1575"), "cpi": measure("0.448889"), "creatives": 11,
               "compared": 10})
    );

    let groups = reply.body["groups"].as_array().unwrap();
    assert_eq!(groups.len(), 2, "an untrusted value makes no group: {groups:?}");
    assert_eq!(groups[0]["value"], json!("ugc"));
    assert_eq!(groups[0]["cpi"], measure("0.5"));
    assert_eq!(groups[0]["ratio"], json!("1.113861"));
    assert_eq!(groups[0]["verdict"], json!("pricier"));
    assert_eq!(groups[1]["ratio"], json!("4.455446"));
    assert_eq!(groups[1]["creatives"], json!(5));
    assert_eq!(groups[1]["cheaper"], json!(0));
    assert_eq!(groups[0]["samples"].as_array().unwrap().len(), 3);

    let coverage = reply.body["coverage"].as_array().unwrap();
    let labelled =
        |name: &str| coverage.iter().find(|entry| entry["attribute"] == json!(name)).unwrap()["labelled"].clone();
    assert_eq!(labelled("format"), json!(10));
    assert_eq!(labelled("hook_type"), json!(0));

    let creatives = reply.body["creatives"].as_array().unwrap();
    assert_eq!(creatives.len(), 10);
    assert_eq!(creatives[0]["display_name"], json!("Kind 1"));
    assert_eq!(creatives[0]["cpi"], measure("0.5"));
    assert_eq!(creatives[0]["thumbnail_url"], Value::Null, "its URL has expired");
    assert_eq!(
        creatives[1]["thumbnail_url"],
        json!("https://scontent.example.com/live.jpg?oe=6B208300")
    );
    assert_eq!(
        creatives[2]["thumbnail_url"],
        json!("https://cdn.example.com/plain.jpg")
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_cheaper_kind_is_named_when_the_dearer_ones_carry_the_level() {
    let Some((db, router)) = scenario().await else { return };
    seed_kinds(&db).await;
    run(
        &db.pool,
        &format!("DELETE FROM agg_creative_daily WHERE creative_id = '{}'", creative(11)),
    )
    .await;
    let reply = call(&router, "creative-cost", query(&[APP_C], APP_C, Some("meta"), "20")).await;
    // 700 USD over 875 installs is 0.8.
    assert_eq!(reply.body["total"]["cpi"], measure("0.8"));
    let groups = reply.body["groups"].as_array().unwrap();
    assert_eq!(
        (&groups[0]["value"], &groups[0]["verdict"]),
        (&json!("ugc"), &json!("cheaper"))
    );
    assert_eq!(
        (&groups[0]["ratio"], &groups[0]["cheaper"]),
        (&json!("0.625"), &json!(5))
    );
    assert_eq!(
        (&groups[1]["value"], &groups[1]["verdict"]),
        (&json!("static"), &json!("pricier"))
    );

    let tiktok = call(&router, "creative-cost", query(&[APP_C], APP_C, Some("tiktok"), "20")).await;
    assert_eq!(tiktok.body["platform_code"], json!("tiktok"));
    assert_eq!(tiktok.body["total"]["cpi"], measure("0.5"));
    assert_eq!(tiktok.body["groups"][0]["verdict"], json!("too_few"));
    db.drop_database().await;
}

#[tokio::test]
async fn an_app_outside_the_scope_is_not_found_and_one_without_spend_has_no_level() {
    let Some((db, router)) = scenario().await else { return };
    let foreign = call(&router, "creative-cost", query(&[APP_B], APP_A, None, "20")).await;
    assert_eq!(foreign.status, StatusCode::NOT_FOUND);

    let empty = call(&router, "creative-cost", query(&[APP_X], APP_X, None, "20")).await;
    let _: AnalyticsCreativeCost = empty.contract();
    assert_eq!(empty.body["platform_code"], Value::Null);
    assert_eq!(empty.body["groups"], json!([]));
    assert_eq!(empty.body["total"]["creatives"], json!(0));

    // Installs the Ad Platform never reported are Pending, not zero.
    let unreported = call(&router, "creative-cost", query(&[APP_A], APP_A, Some("meta"), "20")).await;
    assert_eq!(unreported.body["total"]["cpi"], json!({"value": null, "pending": true}));
    assert_eq!(unreported.body["groups"], json!([]));
    assert_eq!(unreported.body["creatives"], json!([]));
    db.drop_database().await;
}
