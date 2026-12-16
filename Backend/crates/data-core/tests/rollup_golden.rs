// The golden fixtures of the rollup (contracts/fixtures): meta-vnd-delivery-2345, provisional-fx-then-official and
// campaign-without-app-id. The fact rows a step expects are written through the real writer, then the rollup runs and
// its tables are compared with the expected files. Money is compared numerically, as the fixture README asks.

mod rollup_support;
mod writer_support;

use std::collections::BTreeMap;
use std::path::PathBuf;

use data_core::ingest::account::AccountContext;
use data_core::ingest::rows::DeliveryFact;
use rust_decimal::Decimal;
use serde_json::Value;
use sqlx::types::Uuid;

use rollup_support::*;
use writer_support::*;

fn fixture(case: &str, file: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/fixtures")
        .join(case)
        .join(file);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|err| panic!("{}: {err}", path.display()));
    serde_json::from_str(&text).unwrap()
}

fn text(value: &Value, key: &str) -> String {
    value[key]
        .as_str()
        .unwrap_or_else(|| panic!("{key} is not a string"))
        .to_owned()
}

fn money(value: &Value, key: &str) -> Decimal {
    dec(&text(value, key))
}

fn count(value: &Value, key: &str) -> Option<i64> {
    value[key].as_i64()
}

// Seeds the Ad Account, the Apps and Campaigns of the context and its FX Rates. Returns the App ids by store_id.
async fn seed_context(db: &TestDb, context: &Value) -> (AccountContext, BTreeMap<String, Uuid>) {
    let account = &context["ad_account"];
    let seeded = db
        .seed_account(
            &text(account, "platform_code"),
            &text(account, "external_id"),
            &text(account, "currency"),
            &text(account, "timezone"),
        )
        .await;
    let mut apps = BTreeMap::new();
    for campaign in context["campaigns"].as_array().unwrap() {
        let app = match campaign["app_store_id"].as_str() {
            Some(store_id) => Some(seed_app_once(db, &mut apps, store_id, &text(campaign, "os")).await),
            None => None,
        };
        db.seed_campaign(&seeded, &text(campaign, "external_id"), app).await;
    }
    seed_rates(db, context).await;
    (seeded, apps)
}

async fn seed_app_once(db: &TestDb, apps: &mut BTreeMap<String, Uuid>, store_id: &str, os: &str) -> Uuid {
    if let Some(id) = apps.get(store_id) {
        return *id;
    }
    let id = db.seed_app(store_id, os).await;
    apps.insert(store_id.to_owned(), id);
    id
}

async fn seed_rates(db: &TestDb, context: &Value) {
    for rate in context["fx_rates"].as_array().unwrap() {
        let stored: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM fx_daily_rates WHERE rate_date = $1::date AND target_currency = $2",
        )
        .bind(text(rate, "rate_date"))
        .bind(text(rate, "source_currency"))
        .fetch_one(&db.pool)
        .await
        .unwrap();
        if stored == 0 {
            seed_fx(
                db,
                &text(rate, "rate_date"),
                &text(rate, "source_currency"),
                &text(rate, "rate"),
                rate["is_override"].as_bool().unwrap_or(false),
            )
            .await;
        }
    }
}

fn delivery_facts(rows: &Value) -> Vec<DeliveryFact> {
    rows.as_array()
        .unwrap()
        .iter()
        .map(|row| DeliveryFact {
            platform_code: text(row, "platform_code"),
            ad_external_id: text(row, "ad_external_id"),
            campaign_external_id: text(row, "campaign_external_id"),
            reporting_date: date(&text(row, "reporting_date")),
            reporting_hour: u8::try_from(row["reporting_hour"].as_u64().unwrap()).unwrap(),
            hourly_unavailable: false,
            os: None,
            spend_original: money(row, "spend_original"),
            original_currency: text(row, "original_currency"),
            fx_rate_applied: money(row, "fx_rate_applied"),
            fx_provisional: row["fx_provisional"].as_bool().unwrap(),
            spend_usd: money(row, "spend_usd"),
            impressions: count(row, "impressions").unwrap(),
            link_clicks: count(row, "link_clicks").unwrap(),
            all_clicks: count(row, "all_clicks").unwrap(),
            click_through_installs: count(row, "click_through_installs"),
            view_through_installs: count(row, "view_through_installs"),
            hook_views: count(row, "hook_views"),
            video_plays: count(row, "video_plays"),
        })
        .collect()
}

async fn write_facts(db: &TestDb, account: &AccountContext, tag: &str, rows: &Value) {
    writer_at(db, NOW)
        .write_batch(
            &batch(account, tag, "2026-12-13T09:50:00+07:00", delivery_facts(rows)),
            None,
        )
        .await
        .unwrap();
}

type FactKey = (String, i16, String, Option<String>, Option<String>);
type FactMoney = (Decimal, Decimal, bool, Decimal);
type StoredFact = (
    String,
    i16,
    String,
    Option<String>,
    Option<String>,
    Decimal,
    Decimal,
    bool,
    Decimal,
);

// No delivery source reports an OS, so the rows are written with none, as the normalizers produce them, and a mapped
// row takes the OS of its App when the rollup reads it: the fixtures' fact OS is compared as that effective OS.
async fn assert_facts(db: &TestDb, expected: &Value) {
    let stored: Vec<StoredFact> = sqlx::query_as(
        "SELECT f.reporting_date::text, f.reporting_hour, d.external_id, a.store_id, coalesce(f.os, a.os), \
                    f.spend_original, \
                    f.fx_rate_applied, f.fx_provisional, f.spend_usd \
             FROM fact_delivery_hourly f JOIN ads d ON d.id = f.ad_id LEFT JOIN apps a ON a.id = f.app_id \
             ORDER BY f.reporting_date, f.reporting_hour, d.external_id",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    let stored: Vec<(FactKey, FactMoney)> = stored
        .into_iter()
        .map(|(day, hour, ad, store_id, os, original, rate, provisional, usd)| {
            ((day, hour, ad, store_id, os), (original, rate, provisional, usd))
        })
        .collect();
    let wanted: Vec<(FactKey, FactMoney)> = expected
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            (
                (
                    text(row, "reporting_date"),
                    i16::try_from(row["reporting_hour"].as_i64().unwrap()).unwrap(),
                    text(row, "ad_external_id"),
                    row["app_store_id"].as_str().map(str::to_owned),
                    row["os"].as_str().map(str::to_owned),
                ),
                (
                    money(row, "spend_original"),
                    money(row, "fx_rate_applied"),
                    row["fx_provisional"].as_bool().unwrap(),
                    money(row, "spend_usd"),
                ),
            )
        })
        .collect();
    assert_eq!(stored, wanted);
}

async fn assert_hourly(db: &TestDb, expected: &Value) {
    let stored: Vec<_> = hourly(db)
        .await
        .into_iter()
        .map(|row| {
            let by_currency: BTreeMap<String, Decimal> = row
                .by_currency
                .as_object()
                .unwrap()
                .iter()
                .map(|(currency, amount)| (currency.clone(), dec(amount.as_str().unwrap())))
                .collect();
            let key = (row.day, row.hour, row.store_id, row.os, row.platform);
            (key, row.spend_usd, by_currency, row.impressions, row.link_clicks)
        })
        .collect();
    let wanted: Vec<_> = expected
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            let by_currency: BTreeMap<String, Decimal> = row["spend_original_by_ccy"]
                .as_object()
                .unwrap()
                .iter()
                .map(|(currency, amount)| (currency.clone(), dec(amount.as_str().unwrap())))
                .collect();
            let key = (
                text(row, "reporting_date"),
                i16::try_from(row["reporting_hour"].as_i64().unwrap()).unwrap(),
                text(row, "app_store_id"),
                text(row, "os"),
                text(row, "platform_code"),
            );
            let impressions = count(row, "impressions").unwrap();
            (
                key,
                money(row, "spend_usd"),
                by_currency,
                impressions,
                count(row, "link_clicks").unwrap(),
            )
        })
        .collect();
    assert_eq!(stored, wanted);
}

// Cost Export caches are kept per Store ID; every Store ID the fixture lists must have been cleared by the step.
fn assert_cleared(cache: &MemoryCostExportCacheHandle, before: &BTreeMap<String, u64>, expected: &Value) {
    for entry in expected.as_array().unwrap() {
        let store_id = text(entry, "app_store_id");
        let earlier = before.get(&store_id).copied().unwrap_or_default();
        assert!(
            cache.generation(&store_id) > earlier,
            "the Cost Export cache of {store_id} was cleared"
        );
    }
}

type MemoryCostExportCacheHandle = std::sync::Arc<data_core::rollup::MemoryCostExportCache>;

fn generations(cache: &MemoryCostExportCacheHandle, apps: &BTreeMap<String, Uuid>) -> BTreeMap<String, u64> {
    apps.keys()
        .map(|store_id| (store_id.clone(), cache.generation(store_id)))
        .collect()
}

#[tokio::test]
async fn meta_vnd_delivery_2345_rolls_up_into_the_hours_and_the_cost_export_days_of_the_fixture() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let case = "meta-vnd-delivery-2345";
    let (account, _apps) = seed_context(&db, &fixture(case, "input/context.json")).await;
    write_facts(
        &db,
        &account,
        "golden",
        &fixture(case, "expected/fact_delivery_hourly.json"),
    )
    .await;
    let (rollup, _cache) = rollup(&db);

    rollup.refresh_changed().await.unwrap();

    assert_facts(&db, &fixture(case, "expected/fact_delivery_hourly.json")).await;
    assert_hourly(&db, &fixture(case, "expected/agg_app_hourly_spend.json")).await;
    let days: Vec<(String, Decimal)> = sqlx::query_as(
        "SELECT reporting_date::text, sum(spend_usd) FROM agg_app_hourly_spend GROUP BY reporting_date ORDER BY 1",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    let wanted: Vec<(String, Decimal)> = fixture(case, "expected/cost_export_daily.json")
        .as_array()
        .unwrap()
        .iter()
        .map(|day| (text(day, "date"), money(day, "spend_usd")))
        .collect();
    assert_eq!(days, wanted);
    db.drop_database().await;
}

#[tokio::test]
async fn provisional_fx_then_official_reprices_the_day_as_the_fixture_expects() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let case = "provisional-fx-then-official";
    let (account, apps) = seed_context(&db, &fixture(case, "input/step-1/context.json")).await;
    write_facts(
        &db,
        &account,
        "golden",
        &fixture(case, "expected/step-1/fact_delivery_hourly.json"),
    )
    .await;
    let (rollup, cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    assert_hourly(&db, &fixture(case, "expected/step-1/agg_app_hourly_spend.json")).await;
    let before = generations(&cache, &apps);

    seed_rates(&db, &fixture(case, "input/step-2/context.json")).await;
    let event = fixture(case, "input/step-2/fx_updated_event.json");
    let rate = fixture(case, "input/step-2/context.json")["fx_rates"]
        .as_array()
        .unwrap()
        .iter()
        .find(|rate| rate["rate_date"] == event["rate_date"])
        .map(|rate| text(rate, "rate"))
        .unwrap();
    rollup
        .handle_event(&fx_updated(
            &text(&event, "rate_date"),
            &text(&event, "source_currency"),
            &rate,
            "vietcombank",
        ))
        .await
        .unwrap();

    assert_facts(&db, &fixture(case, "expected/step-2/fact_delivery_hourly.json")).await;
    assert_hourly(&db, &fixture(case, "expected/step-2/agg_app_hourly_spend.json")).await;
    assert_cleared(
        &cache,
        &before,
        &fixture(case, "expected/step-2/cache_invalidations.json"),
    );
    db.drop_database().await;
}

#[tokio::test]
async fn campaign_without_app_id_stays_out_until_assigned_then_takes_the_app_and_its_os() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let case = "campaign-without-app-id";
    let (account, _apps) = seed_context(&db, &fixture(case, "input/step-1/context.json")).await;
    write_facts(
        &db,
        &account,
        "golden",
        &fixture(case, "expected/step-1/fact_delivery_hourly.json"),
    )
    .await;
    let (rollup, cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    assert_facts(&db, &fixture(case, "expected/step-1/fact_delivery_hourly.json")).await;
    assert_hourly(&db, &fixture(case, "expected/step-1/agg_app_hourly_spend.json")).await;

    let event = fixture(case, "input/step-2/mapping_changed_event.json");
    let mut apps = BTreeMap::new();
    let app = seed_app_once(&db, &mut apps, &text(&event, "app_store_id"), &text(&event, "os")).await;
    let before = generations(&cache, &apps);
    let campaign_external_id = text(&event, "campaign_external_id");
    assign_app(&db, &campaign_external_id, Some(app)).await;
    let campaign = campaign_id(&db, &campaign_external_id).await;
    rollup
        .handle_event(&mapping_changed(campaign, None, Some(app)))
        .await
        .unwrap();

    assert_facts(&db, &fixture(case, "expected/step-2/fact_delivery_hourly.json")).await;
    assert_hourly(&db, &fixture(case, "expected/step-2/agg_app_hourly_spend.json")).await;
    assert_cleared(
        &cache,
        &before,
        &fixture(case, "expected/step-2/cache_invalidations.json"),
    );
    db.drop_database().await;
}
