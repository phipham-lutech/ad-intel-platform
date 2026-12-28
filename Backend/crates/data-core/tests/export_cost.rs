// Cost Export GET /api/export/cost against a real Postgres: authentication, the store scope, validation, cost in the
// original currency per campaign, the default range and the call log.

mod export_support;
mod writer_support;

use export_support::*;
use serde_json::{Value, json};
use sqlx::types::Uuid;
use writer_support::*;

const WINDOW: &str = "from=2026-12-01&to=2026-12-12";

fn platform_entry<'a>(body: &'a Value, platform: &str) -> &'a Value {
    body["by_platform"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["platform"] == platform)
        .expect("platform present")
}

fn campaign(platform: &Value, id: Uuid) -> &Value {
    platform["campaigns"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["campaign_id"] == id.to_string())
        .expect("campaign present")
}

#[tokio::test]
async fn missing_store_id_and_platform_are_reported() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let app = router(&seed.db);
    let no_store = send(&app, get("platform=meta", API_KEY, SECRET, now(), ALLOWED_IP)).await;
    assert_eq!((no_store.status, code(&no_store)), (400, "STORE_ID_REQUIRED"));
    let no_platform = send(
        &app,
        get("store_id=com.lutech.export", API_KEY, SECRET, now(), ALLOWED_IP),
    )
    .await;
    assert_eq!((no_platform.status, code(&no_platform)), (400, "PLATFORM_REQUIRED"));
    let bad_platform = send(
        &app,
        get(
            "store_id=com.lutech.export&platform=meta,foo",
            API_KEY,
            SECRET,
            now(),
            ALLOWED_IP,
        ),
    )
    .await;
    assert_eq!(
        (
            bad_platform.status,
            code(&bad_platform),
            &bad_platform.body["params"]["value"]
        ),
        (400, "PLATFORM_INVALID", &json!("meta,foo"))
    );
    seed.db.drop_database().await;
}

#[tokio::test]
async fn refuses_unknown_wrong_signature_stale_timestamp_and_other_ip() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    insert_consumer(
        &seed.db,
        "old",
        "revoked-key",
        SECRET,
        &["203.0.113.0/24"],
        &[STORE],
        "revoked",
    )
    .await;
    let app = router(&seed.db);
    let query = format!("store_id={STORE}&platform=meta&{WINDOW}");
    let now = now();
    let cases = [
        (
            get(&query, "unknown-key", SECRET, now, ALLOWED_IP),
            401,
            "UNAUTHENTICATED",
        ),
        (
            get(&query, "revoked-key", SECRET, now, ALLOWED_IP),
            401,
            "UNAUTHENTICATED",
        ),
        (
            get(&query, API_KEY, b"wrong-secret", now, ALLOWED_IP),
            401,
            "SIGNATURE_INVALID",
        ),
        (
            get(&query, API_KEY, SECRET, now - 600, ALLOWED_IP),
            401,
            "TIMESTAMP_INVALID",
        ),
        (get(&query, API_KEY, SECRET, now, "198.51.100.7"), 403, "IP_NOT_ALLOWED"),
    ];
    for (request, status, error) in cases {
        let reply = send(&app, request).await;
        assert_eq!((reply.status, code(&reply)), (status, error));
    }
    seed.db.drop_database().await;
}

#[tokio::test]
async fn a_tampered_query_breaks_the_signature() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let app = router(&seed.db);
    let signed = format!("store_id={STORE}&platform=meta&{WINDOW}");
    let sent = format!("store_id={OTHER_STORE}&platform=meta&{WINDOW}");
    let reply = send(&app, get_with(&signed, &sent, API_KEY, SECRET, now(), ALLOWED_IP)).await;
    assert_eq!((reply.status, code(&reply)), (401, "SIGNATURE_INVALID"));
    seed.db.drop_database().await;
}

#[tokio::test]
async fn a_store_outside_the_consumer_scope_is_forbidden() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let app = router(&seed.db);
    let query = format!("store_id={OTHER_STORE}&platform=meta&{WINDOW}");
    let reply = send(&app, get(&query, API_KEY, SECRET, now(), ALLOWED_IP)).await;
    assert_eq!((reply.status, code(&reply)), (403, "STORE_ID_FORBIDDEN"));
    seed.db.drop_database().await;
}

#[tokio::test]
async fn returns_cost_per_campaign_in_its_original_currency() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    insert_fact(
        &seed.db,
        Fact {
            campaign: seed.meta_a,
            app: Some(seed.app),
            platform: "meta",
            day: "2026-12-10",
            hour: 9,
            spend: "10.5",
            currency: "USD",
        },
    )
    .await;
    insert_fact(
        &seed.db,
        Fact {
            campaign: seed.meta_a,
            app: Some(seed.app),
            platform: "meta",
            day: "2026-12-10",
            hour: 10,
            spend: "2.25",
            currency: "USD",
        },
    )
    .await;
    insert_fact(
        &seed.db,
        Fact {
            campaign: seed.meta_b,
            app: Some(seed.app),
            platform: "meta",
            day: "2026-12-11",
            hour: 3,
            spend: "1",
            currency: "USD",
        },
    )
    .await;
    insert_fact(
        &seed.db,
        Fact {
            campaign: seed.tiktok_a,
            app: Some(seed.app),
            platform: "tiktok",
            day: "2026-12-10",
            hour: 8,
            spend: "250000",
            currency: "VND",
        },
    )
    .await;
    insert_fact(
        &seed.db,
        Fact {
            campaign: seed.unmapped,
            app: None,
            platform: "meta",
            day: "2026-12-10",
            hour: 1,
            spend: "1000",
            currency: "USD",
        },
    )
    .await;
    insert_fact(
        &seed.db,
        Fact {
            campaign: seed.other,
            app: Some(seed.other_app),
            platform: "meta",
            day: "2026-12-10",
            hour: 1,
            spend: "999",
            currency: "USD",
        },
    )
    .await;
    // The rows that are not exported are the newest ones: data_as_of must not come from them.
    sqlx::query(
        "UPDATE fact_delivery_hourly SET observed_at = CASE WHEN campaign_id = $1 THEN '2026-12-10T12:00:00Z' \
         WHEN campaign_id IN ($2, $3) THEN '2026-12-12T00:00:00Z' ELSE '2026-12-10T11:00:00Z' END::timestamptz",
    )
    .bind(seed.tiktok_a)
    .bind(seed.unmapped)
    .bind(seed.other)
    .execute(&seed.db.pool)
    .await
    .unwrap();

    let app = router(&seed.db);
    let query = format!("store_id={STORE}&platform=meta,tiktok&{WINDOW}");
    let reply = send(&app, get(&query, API_KEY, SECRET, now(), ALLOWED_IP)).await;
    assert_eq!(reply.status, 200);
    assert_eq!(reply.body["store_id"], STORE);
    assert_eq!(reply.body["platform_filter"], json!(["meta", "tiktok"]));
    assert_eq!(reply.body["data_as_of"], "2026-12-10T12:00:00Z");

    let meta = platform_entry(&reply.body, "meta");
    assert!(meta.get("cost").is_none() && meta.get("total").is_none());
    let a = campaign(meta, seed.meta_a);
    assert_eq!((&a["cost"], &a["currency"]), (&json!("12.7500"), &json!("USD")));
    let b = campaign(meta, seed.meta_b);
    assert_eq!(b["cost"], "1.0000");

    let tiktok = platform_entry(&reply.body, "tiktok");
    let t = campaign(tiktok, seed.tiktok_a);
    assert_eq!((&t["cost"], &t["currency"]), (&json!("250000.0000"), &json!("VND")));

    assert!(reply.body.get("total").is_none());
    assert!(reply.body.get("pending_hours").is_none());
    let text = reply.body.to_string();
    assert!(
        !text.contains(&seed.unmapped.to_string()),
        "unmapped campaigns are not exported"
    );
    assert!(
        !text.contains(&seed.other.to_string()),
        "campaigns of another store are not exported"
    );
    seed.db.drop_database().await;
}

#[tokio::test]
async fn a_platform_without_campaigns_is_empty_not_an_error() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let app = router(&seed.db);
    let query = format!("store_id={STORE}&platform=google&{WINDOW}");
    let reply = send(&app, get(&query, API_KEY, SECRET, now(), ALLOWED_IP)).await;
    assert_eq!(reply.status, 200);
    assert_eq!(platform_entry(&reply.body, "google")["campaigns"], json!([]));
    seed.db.drop_database().await;
}

#[tokio::test]
async fn without_from_and_to_the_range_is_three_months_back_from_today() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    // The fact table is partitioned by month; a 2020 row needs its partition first.
    sqlx::query("SELECT ensure_fact_partitions('2020-01-01', '2020-01-31')")
        .execute(&seed.db.pool)
        .await
        .unwrap();
    insert_fact(
        &seed.db,
        Fact {
            campaign: seed.meta_a,
            app: Some(seed.app),
            platform: "meta",
            day: "2020-01-05",
            hour: 9,
            spend: "5",
            currency: "USD",
        },
    )
    .await;
    let app = router(&seed.db);

    let default = format!("store_id={STORE}&platform=meta");
    let reply = send(&app, get(&default, API_KEY, SECRET, now(), ALLOWED_IP)).await;
    assert_eq!(reply.status, 200);
    assert_eq!(platform_entry(&reply.body, "meta")["campaigns"], json!([]));

    let explicit = format!("store_id={STORE}&platform=meta&from=2020-01-01&to=2020-01-31");
    let reply = send(&app, get(&explicit, API_KEY, SECRET, now(), ALLOWED_IP)).await;
    assert_eq!(
        campaign(platform_entry(&reply.body, "meta"), seed.meta_a)["cost"],
        "5.0000"
    );
    seed.db.drop_database().await;
}

#[tokio::test]
async fn reversed_or_over_92_day_ranges_are_refused() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let app = router(&seed.db);
    for range in ["from=2026-12-20&to=2026-12-01", "from=2026-01-01&to=2026-12-20"] {
        let query = format!("store_id={STORE}&platform=meta&{range}");
        let reply = send(&app, get(&query, API_KEY, SECRET, now(), ALLOWED_IP)).await;
        assert_eq!(
            (reply.status, code(&reply)),
            (400, "EXPORT_RANGE_INVALID"),
            "range {range}"
        );
    }
    seed.db.drop_database().await;
}

#[tokio::test]
async fn every_call_is_logged_including_refused_ones() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let app = router(&seed.db);
    let query = format!("store_id={STORE}&platform=meta&{WINDOW}");
    let refused = send(&app, get(&query, "unknown-key", SECRET, now(), ALLOWED_IP)).await;
    assert_eq!(refused.status, 401);
    let ok = send(&app, get(&query, API_KEY, SECRET, now(), ALLOWED_IP)).await;
    assert_eq!(ok.status, 200);

    wait_for_log(&seed.db, 2).await;
    let (refused_rows, ok_rows): (i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE status_code = 401 AND consumer_id IS NULL), \
                count(*) FILTER (WHERE status_code = 200 AND consumer_id IS NOT NULL) \
         FROM export_call_log",
    )
    .fetch_one(&seed.db.pool)
    .await
    .unwrap();
    assert_eq!((refused_rows, ok_rows), (1, 1));
    seed.db.drop_database().await;
}
