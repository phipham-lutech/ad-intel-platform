// Cost Export GET /api/export/cost/daily against a real Postgres: one row per day, network and currency for an Android
// package or an iOS bundle ID, the freshness and warnings of the data, the store scope and the refusals.

mod export_support;
mod writer_support;

use export_support::*;
use serde_json::{Value, json};
use sqlx::types::Uuid;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use writer_support::*;

const WINDOW: &str = "from=2026-12-01&to=2026-12-12";
const APP_STORE_ID: &str = "6450000001";
const BUNDLE_ID: &str = "com.lutech.export.ios";

fn fact<'a>(campaign: Uuid, app: Uuid, platform: &'a str, day: &'a str, spend: &'a str, currency: &'a str) -> Fact<'a> {
    Fact {
        campaign,
        app: Some(app),
        platform,
        day,
        hour: 3,
        spend,
        currency,
    }
}

async fn set_bundle_id(db: &TestDb, app: Uuid, bundle_id: &str) {
    sqlx::query("UPDATE apps SET bundle_id = $2 WHERE id = $1")
        .bind(app)
        .bind(bundle_id)
        .execute(&db.pool)
        .await
        .unwrap();
}

async fn allow_stores(db: &TestDb, stores: &[&str]) {
    let stores: Vec<String> = stores.iter().map(|value| (*value).to_owned()).collect();
    sqlx::query("UPDATE cost_consumers SET store_ids = $1")
        .bind(stores)
        .execute(&db.pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn android_spend_is_summed_per_day_network_and_currency() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    for row in [
        fact(seed.meta_a, seed.app, "meta", "2026-12-05", "1.25", "USD"),
        fact(seed.meta_b, seed.app, "meta", "2026-12-05", "1.25", "USD"),
        fact(seed.meta_a, seed.app, "meta", "2026-12-05", "30000", "VND"),
        fact(seed.meta_a, seed.app, "meta", "2026-12-06", "4", "USD"),
        fact(seed.tiktok_a, seed.app, "tiktok", "2026-12-05", "150000", "VND"),
        fact(seed.meta_a, seed.app, "meta", "2026-11-30", "99", "USD"),
        fact(seed.other, seed.other_app, "meta", "2026-12-05", "77", "USD"),
    ] {
        insert_fact(db, row).await;
    }
    let app = router(db);

    let all = send(&app, get_daily(&format!("package_id={STORE}&{WINDOW}"))).await;
    assert_eq!(all.status, 200);
    let row = |network: &str, date: &str, ad_spend: &str, currency: &str| json!({ "package_id": STORE, "os": "android", "package_name": STORE, "bundle_id": null, "network": network, "date": date, "ad_spend": ad_spend, "currency": currency });
    assert_eq!(
        all.body["data"],
        json!([
            row("meta-ads", "2026-12-05", "2.5", "USD"),
            row("meta-ads", "2026-12-05", "30000", "VND"),
            row("tiktok-bussiness", "2026-12-05", "150000", "VND"),
            row("meta-ads", "2026-12-06", "4", "USD"),
        ])
    );

    let one = send(
        &app,
        get_daily(&format!("package_id={STORE}&network=tiktok-bussiness&{WINDOW}")),
    )
    .await;
    assert_eq!(
        one.body["data"],
        json!([row("tiktok-bussiness", "2026-12-05", "150000", "VND")])
    );

    let none = send(
        &app,
        get_daily(&format!("package_id={STORE}&network=google-ads&{WINDOW}")),
    )
    .await;
    // The Ad Accounts of the seed are not tracked, so there is nothing to judge.
    assert_eq!(
        (none.status, none.body),
        (
            200,
            json!({ "status": "ok", "freshness": [], "warnings": [], "data": [] })
        )
    );
    seed.db.drop_database().await;
}

#[tokio::test]
async fn an_ios_row_has_the_app_store_number_and_the_bundle_id() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let ios = db.seed_app(APP_STORE_ID, "ios").await;
    allow_stores(db, &[STORE, APP_STORE_ID]).await;
    insert_fact(db, fact(seed.meta_a, ios, "meta", "2026-12-05", "2.5", "USD")).await;
    let app = router(db);

    let row = |bundle_id: Option<&str>| json!([{ "package_id": APP_STORE_ID, "os": "ios", "package_name": null, "bundle_id": bundle_id, "network": "meta-ads", "date": "2026-12-05", "ad_spend": "2.5", "currency": "USD" }]);

    let unknown = send(&app, get_daily(&format!("package_id={APP_STORE_ID}&{WINDOW}"))).await;
    assert_eq!((unknown.status, &unknown.body["data"]), (200, &row(None)));

    set_bundle_id(db, ios, BUNDLE_ID).await;
    for package_id in [BUNDLE_ID, APP_STORE_ID] {
        let reply = send(&app, get_daily(&format!("package_id={package_id}&{WINDOW}"))).await;
        assert_eq!((reply.status, &reply.body["data"]), (200, &row(Some(BUNDLE_ID))));
    }
    seed.db.drop_database().await;
}

#[tokio::test]
async fn regions_of_wrong_data_are_warned_about() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let app = router(db);
    sqlx::query("UPDATE ad_accounts SET is_tracked = true")
        .execute(&db.pool)
        .await
        .unwrap();
    // Every hour of 5 to 8 December was read well after it ended, by the Meta account only.
    sqlx::query(
        "INSERT INTO ingestion_watermarks \
         (source, ad_account_id, reporting_date, reporting_hour, kind, status, last_synced_at) \
         SELECT 'meta', a.id, d::date, h, 'delivery', 'ok', '2026-12-20T02:15:00Z' FROM ad_accounts a, \
           generate_series('2026-12-05'::date, '2026-12-08'::date, '1 day') d, generate_series(0, 23) h \
         WHERE a.platform_code = 'meta'",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let query = |network: &str| format!("package_id={STORE}&network={network}&from=2026-12-05&to=2026-12-08");

    let good = send(&app, get_daily(&query("meta-ads"))).await;
    assert_eq!(
        good.body,
        json!({
            "status": "ok",
            "freshness": [{ "network": "meta-ads", "synced_at": "2026-12-20T02:15:00Z" }],
            "warnings": [],
            "data": [],
        })
    );

    // 5 and 6 December lack an hour; on 8 December one alert is about Spend and still open, one is about clicks.
    for statement in [
        "DELETE FROM ingestion_watermarks WHERE reporting_date = '2026-12-05' AND reporting_hour = 7",
        "UPDATE ingestion_watermarks SET status = 'pending' WHERE reporting_date = '2026-12-06' AND reporting_hour = 9",
        "INSERT INTO anomaly_holds \
         (source, ad_account_id, reporting_date, reporting_hour, kind, rule, observed, baseline) \
         SELECT 'meta', id, d::date, 4, 'delivery', rule, 100, 1 FROM ad_accounts, \
           (VALUES ('2026-12-07', 'LINK_CLICK_DROP'), ('2026-12-08', 'SPEND_SPIKE')) alerts (d, rule) \
         WHERE platform_code = 'meta'",
    ] {
        sqlx::query(statement).execute(&db.pool).await.unwrap();
    }
    let reply = send(&app, get_daily(&query("meta-ads,tiktok-bussiness"))).await;
    assert_eq!((reply.status, &reply.body["status"]), (200, &json!("warning")));
    assert_eq!(
        reply.body["freshness"],
        json!([
            { "network": "meta-ads", "synced_at": "2026-12-20T02:15:00Z" },
            { "network": "tiktok-bussiness", "synced_at": null },
        ])
    );
    let warnings: Vec<_> = reply.body["warnings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|warning| ["code", "network", "from", "to"].map(|key| warning[key].as_str().unwrap()))
        .collect();
    assert_eq!(
        warnings,
        [
            ["DATA_MISSING", "meta-ads", "2026-12-05", "2026-12-06"],
            ["DATA_SUSPECT", "meta-ads", "2026-12-08", "2026-12-08"],
            ["DATA_MISSING", "tiktok-bussiness", "2026-12-05", "2026-12-08"],
        ]
    );

    sqlx::query("UPDATE anomaly_holds SET status = 'released', resolved_at = now()")
        .execute(&db.pool)
        .await
        .unwrap();
    let released = send(&app, get_daily(&query("meta-ads"))).await;
    assert_eq!(released.body["warnings"].as_array().unwrap().len(), 1);

    // The last check found 7 December different from the platform and 8 December equal to it.
    sqlx::query(
        "INSERT INTO delivery_value_checks \
         (ad_account_id, reporting_date, checked_at, mismatched, platform_totals, stored_totals) \
         SELECT id, d::date, now(), metrics::text[], '{}', '{}' FROM ad_accounts, \
           (VALUES ('2026-12-07', '{spend}'), ('2026-12-08', '{}')) checks (d, metrics) WHERE platform_code = 'meta'",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    let checked = send(&app, get_daily(&query("meta-ads"))).await;
    let mismatch = &checked.body["warnings"][1];
    assert_eq!(
        ["code", "from", "to"].map(|key| mismatch[key].as_str().unwrap()),
        ["DATA_MISMATCH", "2026-12-07", "2026-12-07"]
    );
    assert_eq!(checked.body["warnings"].as_array().unwrap().len(), 2);
    seed.db.drop_database().await;
}

#[tokio::test]
async fn spend_without_an_app_is_warned_about_to_the_apps_it_may_belong_to() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let app = router(db);
    let query = format!("package_id={STORE}&from=2026-12-05&to=2026-12-08");
    let warned = |reply: &Reply| -> Vec<Vec<String>> {
        let fields =
            |warning: &Value| ["code", "network", "from", "to"].map(|key| warning[key].as_str().unwrap().into());
        let warnings = reply.body["warnings"].as_array().unwrap();
        warnings.iter().map(|warning| fields(warning).to_vec()).collect()
    };
    for (day, spend) in [("2026-12-05", "3"), ("2026-12-06", "2"), ("2026-12-08", "0")] {
        for (campaign, platform) in [(seed.meta_b, "meta"), (seed.tiktok_a, "tiktok")] {
            let row = fact(campaign, seed.app, platform, day, spend, "USD");
            insert_fact(db, Fact { app: None, ..row }).await;
        }
    }
    let unmap = |id: Uuid| sqlx::query("UPDATE campaigns SET app_id = NULL WHERE id = $1").bind(id);
    unmap(seed.meta_b).execute(&db.pool).await.unwrap();
    unmap(seed.tiktok_a).execute(&db.pool).await.unwrap();

    // Meta: the account also holds a Campaign of this App. TikTok: no Campaign of the network has an App.
    let reply = send(&app, get_daily(&query)).await;
    assert_eq!((reply.status, &reply.body["status"]), (200, &json!("warning")));
    assert_eq!(
        warned(&reply),
        [
            ["DATA_UNMAPPED", "meta-ads", "2026-12-05", "2026-12-06"],
            ["DATA_UNMAPPED", "tiktok-bussiness", "2026-12-05", "2026-12-06"],
        ]
    );

    // An account without a Campaign of this App says nothing about it once the network has mapped Campaigns.
    sqlx::query("UPDATE campaigns SET app_id = $1 WHERE platform_code = 'meta' AND app_id = $2")
        .bind(seed.other_app)
        .bind(seed.app)
        .execute(&db.pool)
        .await
        .unwrap();
    let elsewhere = send(&app, get_daily(&format!("{query}&network=meta-ads"))).await;
    assert_eq!(warned(&elsewhere), Vec::<Vec<String>>::new());
    seed.db.drop_database().await;
}

#[tokio::test]
async fn a_package_shared_by_both_systems_needs_the_os() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let ios = db.seed_app(APP_STORE_ID, "ios").await;
    set_bundle_id(db, ios, STORE).await;
    insert_fact(db, fact(seed.meta_a, seed.app, "meta", "2026-12-05", "1", "USD")).await;
    insert_fact(db, fact(seed.meta_b, ios, "meta", "2026-12-05", "2", "USD")).await;
    let app = router(db);
    let query = format!("package_id={STORE}&{WINDOW}");

    // The iOS App is outside the scope, so nothing is ambiguous and none of its Spend shows.
    let scoped = send(&app, get_daily(&query)).await;
    assert_eq!((scoped.status, &scoped.body["data"][0]["ad_spend"]), (200, &json!("1")));

    allow_stores(db, &[STORE, APP_STORE_ID]).await;
    let ambiguous = send(&app, get_daily(&query)).await;
    assert_eq!((ambiguous.status, code(&ambiguous)), (409, "PACKAGE_ID_AMBIGUOUS"));
    for (os, spend) in [("android", "1"), ("ios", "2")] {
        let reply = send(&app, get_daily(&format!("{query}&os={os}"))).await;
        assert_eq!(reply.body["data"].as_array().unwrap().len(), 1);
        assert_eq!(reply.body["data"][0]["ad_spend"], spend);
    }
    seed.db.drop_database().await;
}

#[tokio::test]
async fn refusals_are_coded_and_every_call_is_logged_with_the_store_id() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let ios = db.seed_app(APP_STORE_ID, "ios").await;
    set_bundle_id(db, ios, BUNDLE_ID).await;
    let app = router(db);
    let cases = [
        (WINDOW.to_owned(), 400, "PACKAGE_ID_REQUIRED"),
        (
            format!("package_id={OTHER_STORE}&{WINDOW}"),
            403,
            "PACKAGE_ID_FORBIDDEN",
        ),
        (format!("package_id={BUNDLE_ID}&{WINDOW}"), 403, "PACKAGE_ID_FORBIDDEN"),
        (format!("package_id=com.unknown&{WINDOW}"), 403, "PACKAGE_ID_FORBIDDEN"),
        (
            format!("package_id={STORE}&network=meta&{WINDOW}"),
            400,
            "NETWORK_INVALID",
        ),
        (format!("package_id={STORE}&os=web&{WINDOW}"), 400, "OS_INVALID"),
        (
            format!("package_id={STORE}&from=2026-01-01&to=2026-12-01"),
            400,
            "EXPORT_RANGE_INVALID",
        ),
    ];
    let expected = cases.len() as i64;
    for (query, status, error) in cases {
        let reply = send(&app, get_daily(&query)).await;
        assert_eq!((reply.status, code(&reply)), (status, error), "{query}");
    }
    wait_for_log(db, expected).await;

    allow_stores(db, &[APP_STORE_ID]).await;
    assert_eq!(
        send(&app, get_daily(&format!("package_id={BUNDLE_ID}&{WINDOW}")))
            .await
            .status,
        200
    );
    wait_for_log(db, expected + 1).await;
    let logged: String = sqlx::query_scalar("SELECT store_id FROM export_call_log WHERE status_code = 200")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(logged, APP_STORE_ID);
    seed.db.drop_database().await;
}

#[tokio::test]
async fn a_signature_made_for_the_campaign_route_does_not_open_the_daily_one() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let query = format!("package_id={STORE}&{WINDOW}");
    let mut request = get(&query, API_KEY, SECRET, now(), ALLOWED_IP);
    *request.uri_mut() = format!("{DAILY_PATH}?{query}").parse().unwrap();
    let reply = send(&router(&seed.db), request).await;
    assert_eq!((reply.status, code(&reply)), (401, "SIGNATURE_INVALID"));
    seed.db.drop_database().await;
}

// A caller that reaches data-core without a proxy sends no X-Forwarded-For, so its socket address is checked.
async fn call_directly(address: std::net::SocketAddr, query: &str) -> String {
    let request = get_daily(query);
    let mut text = format!(
        "GET {} HTTP/1.1\r\nhost: {address}\r\nconnection: close\r\n",
        request.uri()
    );
    for (name, value) in request.headers().iter().filter(|(name, _)| *name != "x-forwarded-for") {
        text.push_str(&format!("{name}: {}\r\n", value.to_str().unwrap()));
    }
    text.push_str("\r\n");
    let mut stream = TcpStream::connect(address).await.unwrap();
    stream.write_all(text.as_bytes()).await.unwrap();
    let mut reply = String::new();
    stream.read_to_string(&mut reply).await.unwrap();
    reply
}

#[tokio::test]
async fn a_direct_call_is_checked_by_its_socket_address() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(data_core::server::serve(listener, router(db), std::future::pending()));
    let query = format!("package_id={STORE}&{WINDOW}");

    let refused = call_directly(address, &query).await;
    assert!(refused.starts_with("HTTP/1.1 403"), "{refused}");
    assert!(refused.contains("IP_NOT_ALLOWED"), "{refused}");

    sqlx::query("UPDATE cost_consumers SET ip_allowlist = ARRAY['127.0.0.1/32']::cidr[]")
        .execute(&db.pool)
        .await
        .unwrap();
    let allowed = call_directly(address, &query).await;
    assert!(allowed.starts_with("HTTP/1.1 200"), "{allowed}");
    server.abort();
    seed.db.drop_database().await;
}

#[tokio::test]
async fn the_env_consumer_reads_every_app_from_its_own_address_only() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let app = env_router(&seed.db);
    let secret = ENV_SECRET.as_bytes();
    let call = |path: &str, query: &str, key: &str, secret: &[u8], ip: &str| {
        let request = signed(path, query, query, key, secret, now(), ip);
        let app = app.clone();
        async move {
            let reply = send(&app, request).await;
            (reply.status, code(&reply).to_owned())
        }
    };
    let ok = (200, String::new());
    for store in [STORE, OTHER_STORE] {
        let daily = format!("package_id={store}&{WINDOW}");
        assert_eq!(call(DAILY_PATH, &daily, ENV_API_KEY, secret, ENV_IP).await, ok);
        let campaigns = format!("store_id={store}&platform=meta");
        assert_eq!(call(PATH, &campaigns, ENV_API_KEY, secret, ENV_IP).await, ok);
    }

    let query = format!("package_id={STORE}&{WINDOW}");
    let refused = |status: u16, code: &str| (status, code.to_owned());
    assert_eq!(
        call(DAILY_PATH, &query, ENV_API_KEY, secret, ALLOWED_IP).await,
        refused(403, "IP_NOT_ALLOWED")
    );
    assert_eq!(
        call(DAILY_PATH, &query, ENV_API_KEY, b"wrong", ENV_IP).await,
        refused(401, "SIGNATURE_INVALID")
    );
    assert_eq!(
        call(DAILY_PATH, &query, API_KEY, SECRET, ALLOWED_IP).await,
        refused(401, "UNAUTHENTICATED")
    );
    seed.db.drop_database().await;
}
