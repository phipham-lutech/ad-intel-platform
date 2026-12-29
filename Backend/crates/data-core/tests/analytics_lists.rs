// Campaign list and Creative list of the internal analytics HTTP against a real Postgres: sort, filters, cursor paging,
// Pending versus Zero, and Hook Rate that is only answered for one Ad Platform.

mod analytics_support;
mod writer_support;

use analytics_support::*;
use contracts::analytics_campaign_list_v1::AnalyticsCampaignList;
use contracts::analytics_creative_list_v1::AnalyticsCreativeList;
use contracts::analytics_creative_summary_v1::AnalyticsCreativeSummary;
use serde_json::{Value, json};

async fn scenario() -> Option<(TestDb, axum::Router)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    seed_scenario(&db.pool).await;
    let router = app(db.pool.clone());
    Some((db, router))
}

const BOTH: [&str; 2] = [APP_A, APP_B];

fn ids(reply: &Reply, key: &str) -> Vec<String> {
    reply.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row[key].as_str().unwrap().to_owned())
        .collect()
}

fn campaigns(reply: &Reply) -> Vec<String> {
    ids(reply, "campaign_id")
}

fn creatives(reply: &Reply) -> Vec<String> {
    ids(reply, "creative_id")
}

#[tokio::test]
async fn a_campaign_row_carries_metrics_evaluation_and_pending_flags() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(&router, "campaign-list", list_query(&BOTH, "spend_usd", "desc", 50)).await;
    let list: AnalyticsCampaignList = reply.contract();
    assert_eq!(list.total.get(), 4);
    assert_eq!(campaigns(&reply), [C3, C2, C1, C5]);

    let rows = reply.body["rows"].as_array().unwrap();
    let c1 = &rows[2];
    assert_eq!(c1["name"], json!("Puzzle Meta Winner"));
    assert_eq!(c1["platform_code"], json!("meta"));
    assert_eq!(c1["app_id"], json!(APP_A));
    assert_eq!(c1["os"], json!("android"));
    assert_eq!(c1["spend_usd"], json!("700"));
    assert_eq!(c1["attributed_installs"], json!(350));
    assert_eq!(c1["cpi"], json!("2"));
    assert_eq!(c1["roas"], json!("1.3"));
    assert_eq!(c1["ipm"], json!("2.5"));
    assert_eq!(c1["score"], json!("82.5"));
    assert_eq!(c1["opportunity"], json!("41.25"));
    assert_eq!(c1["label"], json!("winner"));
    assert_eq!(c1["data_trust"], json!("91"));
    assert_eq!(
        c1["gates"],
        json!({"g1_days": true, "g2_spend": true, "g3_installs": true, "g4_trust": true, "g5_stability": true})
    );
    assert_eq!(c1["mmp_pending"], json!(false));

    let c2 = &rows[1];
    assert_eq!(c2["cpi"], json!("1.818182"));
    assert_eq!(c2["score"], Value::Null, "a Peer Group below 5 has no Score");
    assert_eq!(c2["opportunity"], Value::Null, "no Score, no Opportunity");
    assert_eq!(c2["label"], json!("learning"));
    assert_eq!(c2["gates"]["g1_days"], json!(false));

    // C3: one install count is Pending, so installs and CPI are null, revenue still gives ROAS.
    let c3 = &rows[0];
    assert_eq!(c3["attributed_installs"], Value::Null);
    assert_eq!(c3["cpi"], Value::Null);
    assert_eq!(c3["roas"], json!("0.1"));
    assert_eq!(c3["mmp_pending"], json!(true));

    // C5: Spend and nothing else; no Evaluation means every Gate is null, not false.
    let c5 = &rows[3];
    assert_eq!(c5["spend_usd"], json!("350"));
    assert_eq!(c5["attributed_installs"], Value::Null);
    assert_eq!(c5["label"], Value::Null);
    assert_eq!(
        c5["gates"],
        json!({"g1_days": null, "g2_spend": null, "g3_installs": null, "g4_trust": null, "g5_stability": null})
    );
    assert_eq!(c5["mmp_pending"], json!(true));
    db.drop_database().await;
}

#[tokio::test]
async fn rows_without_a_value_sort_last_in_both_directions() {
    let Some((db, router)) = scenario().await else { return };
    for (field, order, expected) in [
        ("cpi", "asc", [C2, C1, C3, C5]),
        ("cpi", "desc", [C1, C2, C3, C5]),
        ("score", "desc", [C1, C2, C3, C5]),
        ("score", "asc", [C1, C2, C3, C5]),
        ("opportunity", "desc", [C1, C2, C3, C5]),
        ("roas", "desc", [C1, C2, C3, C5]),
        ("name", "asc", [C5, C1, C2, C3]),
        ("name", "desc", [C3, C2, C1, C5]),
        ("spend_usd", "asc", [C5, C1, C2, C3]),
        ("attributed_installs", "desc", [C2, C1, C3, C5]),
        ("ipm", "desc", [C1, C2, C3, C5]),
    ] {
        let reply = call(&router, "campaign-list", list_query(&BOTH, field, order, 50)).await;
        let _: AnalyticsCampaignList = reply.contract();
        assert_eq!(campaigns(&reply), expected, "sort {field} {order}");
    }
    db.drop_database().await;
}

#[tokio::test]
async fn the_cursor_walks_every_row_once_for_every_sort() {
    let Some((db, router)) = scenario().await else { return };
    for (field, order) in [
        ("spend_usd", "desc"),
        ("cpi", "asc"),
        ("cpi", "desc"),
        ("score", "desc"),
        ("name", "asc"),
    ] {
        let whole = call(&router, "campaign-list", list_query(&BOTH, field, order, 50)).await;
        let expected = campaigns(&whole);
        for limit in [1u32, 2, 3] {
            let mut seen: Vec<String> = Vec::new();
            let mut cursor = Value::Null;
            for _ in 0..10 {
                let mut query = list_query(&BOTH, field, order, limit);
                query["cursor"] = cursor.clone();
                let page = call(&router, "campaign-list", query).await;
                let _: AnalyticsCampaignList = page.contract();
                assert_eq!(
                    page.body["total"],
                    json!(4),
                    "total counts the whole answer, not the page"
                );
                seen.extend(campaigns(&page));
                cursor = page.body["next_cursor"].clone();
                if cursor.is_null() {
                    break;
                }
            }
            assert_eq!(seen, expected, "sort {field} {order} limit {limit}");
        }
    }
    db.drop_database().await;
}

#[tokio::test]
async fn a_cursor_belongs_to_its_sort() {
    let Some((db, router)) = scenario().await else { return };
    let page = call(&router, "campaign-list", list_query(&BOTH, "spend_usd", "desc", 1)).await;
    let cursor = page.body["next_cursor"].clone();
    assert!(cursor.is_string());
    let mut replay = list_query(&BOTH, "cpi", "desc", 1);
    replay["cursor"] = cursor.clone();
    assert_eq!(call(&router, "campaign-list", replay).await.status, 422);
    let mut flipped = list_query(&BOTH, "spend_usd", "asc", 1);
    flipped["cursor"] = cursor;
    assert_eq!(call(&router, "campaign-list", flipped).await.status, 422);
    db.drop_database().await;
}

#[tokio::test]
async fn filters_apply_before_the_total_is_counted() {
    let Some((db, router)) = scenario().await else { return };
    let mut winners = list_query(&BOTH, "spend_usd", "desc", 50);
    winners["label"] = json!("winner");
    let reply = call(&router, "campaign-list", winners).await;
    assert_eq!(campaigns(&reply), [C1]);
    assert_eq!(reply.body["total"], json!(1));

    let mut search = list_query(&BOTH, "name", "asc", 50);
    search["search"] = json!("META");
    let reply = call(&router, "campaign-list", search).await;
    assert_eq!(campaigns(&reply), [C5, C1, C3]);
    assert_eq!(reply.body["total"], json!(3));

    let mut tiktok = list_query(&BOTH, "spend_usd", "desc", 50);
    tiktok["platform_code"] = json!("tiktok");
    assert_eq!(campaigns(&call(&router, "campaign-list", tiktok).await), [C2]);

    let mut ios = list_query(&BOTH, "spend_usd", "desc", 50);
    ios["os"] = json!("ios");
    assert_eq!(campaigns(&call(&router, "campaign-list", ios).await), [C3]);

    let mut none = list_query(&BOTH, "spend_usd", "desc", 50);
    none["search"] = json!("no such campaign");
    let reply = call(&router, "campaign-list", none).await;
    assert!(campaigns(&reply).is_empty());
    assert_eq!(reply.body["next_cursor"], Value::Null);
    db.drop_database().await;
}

#[tokio::test]
async fn the_evaluation_read_is_the_newest_one_on_or_before_the_end_of_the_range() {
    let Some((db, router)) = scenario().await else { return };
    let mut early = list_query(&[APP_A], "spend_usd", "desc", 50);
    early["range"] = json!({"from": "2026-12-01", "to": "2026-12-06"});
    let reply = call(&router, "campaign-list", early).await;
    let c1 = reply.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["campaign_id"] == json!(C1))
        .unwrap()
        .clone();
    assert_eq!(c1["label"], json!("candidate"));
    assert_eq!(c1["score"], json!("66"));

    let mut late = list_query(&[APP_A], "spend_usd", "desc", 50);
    late["range"] = json!({"from": "2026-12-05", "to": "2026-12-11"});
    let reply = call(&router, "campaign-list", late).await;
    let c1 = reply.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["campaign_id"] == json!(C1))
        .unwrap()
        .clone();
    assert_eq!(c1["label"], json!("fatigued"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_creative_row_is_one_evaluation_unit_with_its_thumbnail() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(
        &router,
        "creative-list",
        creative_query(&[APP_A], "spend_usd", "desc", 50),
    )
    .await;
    let list: AnalyticsCreativeList = reply.contract();
    assert_eq!(list.total.get(), 3);
    assert_eq!(creatives(&reply), [CR2, CR1, CR3]);
    let rows = reply.body["rows"].as_array().unwrap();

    let cr2 = &rows[0];
    assert_eq!(cr2["display_name"], json!("Static B"));
    assert_eq!(cr2["platform_code"], json!("tiktok"));
    assert_eq!(cr2["thumbnail_url"], Value::Null);
    assert_eq!(cr2["spend_usd"], json!("1400"));
    assert_eq!(cr2["attributed_installs"], json!(700));
    assert_eq!(cr2["cpi"], json!("2"));
    assert_eq!(cr2["roas"], json!("0.5"));
    assert_eq!(cr2["ipm"], json!("2"));
    assert_eq!(cr2["label"], json!("candidate"));
    assert_eq!(cr2["platform_only"], json!(false));

    let cr1 = &rows[1];
    assert_eq!(cr1["thumbnail_url"], json!("https://cdn.example.com/cr1.jpg"));
    assert_eq!(cr1["roas"], json!("1.3"));
    assert_eq!(cr1["score"], json!("80"));
    assert_eq!(cr1["label"], json!("winner"));
    assert_eq!(cr1["mmp_pending"], json!(false));

    // CR3 has Delivery and no Adjust Creative data: platform-only, installs unknown, and nothing is "pending" in it.
    let cr3 = &rows[2];
    assert_eq!(cr3["platform_only"], json!(true));
    assert_eq!(cr3["attributed_installs"], Value::Null);
    assert_eq!(cr3["cpi"], Value::Null);
    assert_eq!(cr3["mmp_pending"], json!(false));
    assert_eq!(cr3["spend_usd"], json!("210"));
    db.drop_database().await;
}

#[tokio::test]
async fn hook_rate_is_answered_for_video_creatives_and_sorts_within_one_ad_platform() {
    let Some((db, router)) = scenario().await else { return };
    // Every row is one Ad Platform, so its Hook Rate is answered without a platform filter. CR2 and CR3 are images:
    // the hook views their rows carry do not make a Hook Rate.
    let across = call(
        &router,
        "creative-list",
        creative_query(&[APP_A], "spend_usd", "desc", 50),
    )
    .await;
    let _: AnalyticsCreativeList = across.contract();
    let hook = |id: &str| {
        across.body["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["creative_id"] == json!(id))
            .map(|row| row["hook_rate"].clone())
    };
    assert_eq!(hook(CR1), Some(json!("30")));
    assert_eq!(hook(CR2), Some(Value::Null));
    assert_eq!(hook(CR3), Some(Value::Null));

    let mut meta = creative_query(&[APP_A], "hook_rate", "desc", 50);
    meta["platform_code"] = json!("meta");
    let reply = call(&router, "creative-list", meta).await;
    assert_eq!(creatives(&reply), [CR1, CR3]);
    assert_eq!(reply.body["rows"][0]["hook_rate"], json!("30"));
    assert_eq!(reply.body["rows"][1]["hook_rate"], Value::Null);

    // Rates of different Ad Platforms are not comparable: without a platform every row is last, ordered by id.
    let unsorted = call(
        &router,
        "creative-list",
        creative_query(&[APP_A], "hook_rate", "desc", 50),
    )
    .await;
    assert_eq!(creatives(&unsorted), [CR1, CR2, CR3]);
    db.drop_database().await;
}

#[tokio::test]
async fn a_creative_row_carries_platform_figures_its_campaigns_and_when_it_ran() {
    let Some((db, router)) = scenario().await else { return };
    let reply = call(
        &router,
        "creative-list",
        creative_query(&[APP_A], "spend_usd", "desc", 50),
    )
    .await;
    let row = reply.body["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["creative_id"] == json!(CR1))
        .unwrap()
        .clone();
    assert_eq!(row["impressions"], json!(140_000));
    assert_eq!(row["ctr"], json!({"value": "0.02", "pending": false}));
    assert_eq!(row["cpm"], json!({"value": "5", "pending": false}));
    // The Creative rollup of the scenario reports click-through installs but not view-through ones.
    assert_eq!(row["platform_installs"], json!({"value": null, "pending": true}));
    assert_eq!(row["campaign_count"], json!(1));
    assert_eq!(row["first_delivery_date"], json!("2026-12-01"));
    assert_eq!(row["last_delivery_date"], json!("2026-12-07"));
    db.drop_database().await;
}

#[tokio::test]
async fn attribute_filters_match_the_effective_value_and_every_filter_must_hold() {
    let Some((db, router)) = scenario().await else { return };
    let with = |attributes: Value| {
        let mut query = creative_query(&[APP_A], "spend_usd", "desc", 50);
        query["attributes"] = attributes;
        query
    };
    let ask = |attributes: Value| {
        let router = router.clone();
        async move { creatives(&call(&router, "creative-list", with(attributes)).await) }
    };
    assert_eq!(ask(json!([{"attribute": "format", "value": "ugc"}])).await, [CR1]);
    assert_eq!(ask(json!([{"attribute": "format", "value": "static"}])).await, [CR2]);
    assert_eq!(
        ask(json!([{"attribute": "hook_type", "value": "question"}])).await,
        [CR1]
    );
    // The AI guess "shock" loses to the manual "question": it is not the effective value.
    assert!(
        ask(json!([{"attribute": "hook_type", "value": "shock"}]))
            .await
            .is_empty()
    );
    assert_eq!(
        ask(json!([{"attribute": "format", "value": "ugc"}, {"attribute": "hook_type", "value": "question"}])).await,
        [CR1]
    );
    assert!(
        ask(json!([{"attribute": "format", "value": "ugc"}, {"attribute": "hook_type", "value": "demo"}]))
            .await
            .is_empty()
    );
    db.drop_database().await;
}

#[tokio::test]
async fn creative_filters_sort_and_cursor() {
    let Some((db, router)) = scenario().await else { return };
    let mut candidates = creative_query(&[APP_A], "display_name", "asc", 50);
    candidates["label"] = json!("candidate");
    let reply = call(&router, "creative-list", candidates).await;
    assert_eq!(creatives(&reply), [CR3, CR2]);
    assert_eq!(reply.body["total"], json!(2));

    let mut search = creative_query(&[APP_A], "spend_usd", "desc", 50);
    search["search"] = json!("static");
    assert_eq!(creatives(&call(&router, "creative-list", search).await), [CR2]);

    for (field, order) in [
        ("spend_usd", "desc"),
        ("cpi", "asc"),
        ("roas", "desc"),
        ("score", "desc"),
        ("display_name", "desc"),
    ] {
        let whole = creatives(&call(&router, "creative-list", creative_query(&[APP_A], field, order, 50)).await);
        let mut seen: Vec<String> = Vec::new();
        let mut cursor = Value::Null;
        for _ in 0..10 {
            let mut query = creative_query(&[APP_A], field, order, 1);
            query["cursor"] = cursor.clone();
            let page = call(&router, "creative-list", query).await;
            let _: AnalyticsCreativeList = page.contract();
            seen.extend(creatives(&page));
            cursor = page.body["next_cursor"].clone();
            if cursor.is_null() {
                break;
            }
        }
        assert_eq!(seen, whole, "sort {field} {order}");
    }
    db.drop_database().await;
}

// One Creative running as several Evaluation units (two Ad Platforms, two OSes) gives rows that share its name and, for
// a platform-only unit, its empty CPI: paging must still return every one of them exactly once.
#[tokio::test]
async fn the_cursor_returns_every_unit_of_a_creative_that_runs_on_several_platforms_and_oses() {
    let Some((db, router)) = scenario().await else { return };
    let twin = "00000000-0000-4000-8000-0000000000d4";
    run(
        &db.pool,
        &format!("INSERT INTO creatives (id, display_name) VALUES ('{twin}', 'Twin D')"),
    )
    .await;
    for (platform, os) in [
        ("meta", "android"),
        ("tiktok", "android"),
        ("meta", "ios"),
        ("tiktok", "ios"),
    ] {
        seed_creative_daily(
            &db.pool,
            &CreativeDaily {
                creative: twin,
                app: APP_A,
                os,
                platform,
                spend: "10",
                impressions: 1_000,
                clicks: 10,
                ct: None,
                hooks: None,
            },
        )
        .await;
    }
    for (field, order) in [
        ("display_name", "asc"),
        ("display_name", "desc"),
        ("cpi", "asc"),
        ("spend_usd", "desc"),
    ] {
        let whole = call(&router, "creative-list", creative_query(&[APP_A], field, order, 50)).await;
        let total = whole.body["total"].as_u64().unwrap();
        assert_eq!(creatives(&whole).iter().filter(|id| id.as_str() == twin).count(), 4);
        let mut seen: Vec<(String, String, String)> = Vec::new();
        let mut cursor = Value::Null;
        for _ in 0..20 {
            let mut query = creative_query(&[APP_A], field, order, 1);
            query["cursor"] = cursor.clone();
            let page = call(&router, "creative-list", query).await;
            let _: AnalyticsCreativeList = page.contract();
            for row in page.body["rows"].as_array().unwrap() {
                let text = |key: &str| row[key].as_str().unwrap().to_owned();
                seen.push((text("creative_id"), text("platform_code"), text("os")));
            }
            cursor = page.body["next_cursor"].clone();
            if cursor.is_null() {
                break;
            }
        }
        assert_eq!(seen.len() as u64, total, "sort {field} {order}: {seen:?}");
        let mut distinct = seen.clone();
        distinct.sort();
        distinct.dedup();
        assert_eq!(distinct.len(), seen.len(), "sort {field} {order}: a row came twice");
    }
    db.drop_database().await;
}

// A sort decides which figures are read before paging and which only for the page. The row must not depend on it.
#[tokio::test]
async fn a_row_reads_the_same_whichever_sort_and_page_size_found_it() {
    let Some((_db, router)) = scenario().await else { return };
    let row_key = |row: &Value| {
        ["campaign_id", "creative_id", "app_id", "os", "platform_code"]
            .map(|key| row[key].as_str().unwrap_or_default().to_owned())
    };
    for (endpoint, sorts) in [
        (
            "campaign-list",
            &[
                "spend_usd",
                "name",
                "score",
                "opportunity",
                "roas",
                "cpi",
                "attributed_installs",
                "ipm",
            ][..],
        ),
        (
            "creative-list",
            &["spend_usd", "display_name", "score", "roas", "cpi"][..],
        ),
    ] {
        let mut expected: Option<Vec<Value>> = None;
        for sort in sorts {
            for limit in [1, 50] {
                let mut query = if endpoint == "campaign-list" {
                    list_query(&BOTH, sort, "desc", limit)
                } else {
                    creative_query(&BOTH, sort, "desc", limit)
                };
                let mut rows: Vec<Value> = Vec::new();
                loop {
                    let reply = call(&router, endpoint, query.clone()).await;
                    assert_eq!(reply.status, 200, "{endpoint} by {sort}: {}", reply.body);
                    rows.extend(reply.body["rows"].as_array().unwrap().iter().cloned());
                    if reply.body["next_cursor"].is_null() {
                        break;
                    }
                    query["cursor"] = reply.body["next_cursor"].clone();
                }
                rows.sort_by_key(row_key);
                assert!(rows.len() > 1);
                match &expected {
                    None => expected = Some(rows),
                    Some(expected) => assert_eq!(&rows, expected, "{endpoint} by {sort}, {limit} a page"),
                }
            }
        }
    }
}

// Two more Ads of the first Creative: one of C2 with Delivery in the range, one of C3 with Delivery before it only.
async fn seed_more_campaigns_of_a_creative(db: &TestDb) {
    run(
        &db.pool,
        &format!(
            "INSERT INTO ads (id, campaign_id, external_id, name, platform_media_id, status) VALUES \
               ('00000000-0000-4000-8000-000000000e11', '{C2}', 'ad11', 'Ad 11', \
                '00000000-0000-4000-8000-000000000b01', 'ACTIVE'), \
               ('00000000-0000-4000-8000-000000000e12', '{C3}', 'ad12', 'Ad 12', \
                '00000000-0000-4000-8000-000000000b01', 'ACTIVE'); \
             INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, \
               platform_code, spend_original, original_currency, fx_rate_applied, spend_usd, impressions, link_clicks) \
             SELECT day, hour, ad, campaign, '{APP_A}', 'android', 'meta', 5, 'USD', 1, 5, 0, 0 \
             FROM (VALUES ('2026-12-02'::date, 3, '00000000-0000-4000-8000-000000000e11'::uuid, '{C2}'::uuid), \
                          ('2026-12-03'::date, 4, '00000000-0000-4000-8000-000000000e11'::uuid, '{C2}'::uuid), \
                          ('2026-11-30'::date, 5, '00000000-0000-4000-8000-000000000e12'::uuid, '{C3}'::uuid)) \
                  AS f (day, hour, ad, campaign)"
        ),
    )
    .await;
}

#[tokio::test]
async fn a_creative_counts_each_campaign_that_delivered_it_in_the_range_once() {
    let Some((db, router)) = scenario().await else { return };
    seed_more_campaigns_of_a_creative(&db).await;
    let reply = call(
        &router,
        "creative-list",
        creative_query(&[APP_A], "spend_usd", "desc", 50),
    )
    .await;
    let rows = reply.body["rows"].as_array().unwrap();
    let row = rows.iter().find(|row| row["creative_id"] == json!(CR1)).unwrap();
    assert_eq!(row["campaign_count"], json!(2));
}

#[tokio::test]
async fn the_creative_summary_counts_every_creative_of_the_filters() {
    let Some((db, router)) = scenario().await else { return };
    seed_more_campaigns_of_a_creative(&db).await;
    // The first Creative has an AI Attribute hidden by a manual one, so only the second counts as AI.
    run(
        &db.pool,
        &format!(
            "INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence) VALUES \
               ('{CR2}', 'hook_type', 'ai', 'shock', 0.6), ('{CR2}', 'cta', 'ai', 'install', 0.9); \
             INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd, \
               impressions, link_clicks, all_clicks) \
             VALUES ('2026-12-02', '{CR1}', 'tiktok', '{APP_A}', 'android', 5, 0, 0, 0)"
        ),
    )
    .await;
    let summary = |changes: Value| {
        let mut query = summary_query(&[APP_A]);
        query
            .as_object_mut()
            .unwrap()
            .extend(changes.as_object().unwrap().clone());
        let router = &router;
        async move {
            let answer: AnalyticsCreativeSummary = call(router, "creative-summary", query).await.contract();
            (
                answer.creatives.get(),
                answer.ai_attributed.get(),
                answer.multi_campaign.get(),
                answer.latest_delivery_date.map(|date| date.to_string()),
            )
        }
    };
    let day = |text: &str| Some(text.to_owned());

    // The first Creative ran on two Ad Platforms and is counted once.
    assert_eq!(summary(json!({})).await, (3, 1, 1, day("2026-12-07")));
    assert_eq!(
        summary(json!({"platform_code": "meta"})).await,
        (2, 0, 1, day("2026-12-07"))
    );
    assert_eq!(
        summary(json!({"platform_code": "tiktok"})).await,
        (2, 1, 0, day("2026-12-07"))
    );
    assert_eq!(summary(json!({"os": "android"})).await, (3, 1, 1, day("2026-12-07")));
    assert_eq!(summary(json!({"os": "ios"})).await, (0, 0, 0, None));
    assert_eq!(summary(json!({"app_ids": [APP_B]})).await, (0, 0, 0, None));
    // C2 delivered the first Creative on the 2nd and 3rd only.
    assert_eq!(
        summary(json!({"range": {"from": "2026-12-04", "to": "2026-12-05"}})).await,
        (3, 1, 0, day("2026-12-05"))
    );
    db.drop_database().await;
}
