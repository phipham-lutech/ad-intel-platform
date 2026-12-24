#![allow(dead_code)]

// Shared setup of the rollup integration tests. Facts are written through the real writer, so the rollup is checked on
// what the ingest path leaves behind. Like the writer tests, they need DATABASE_URL and skip without it.

use std::sync::Arc;

use chrono::{DateTime, Utc};
use contracts::events_v1::Event;
use data_core::ingest::account::AccountContext;
use data_core::ingest::rows::{DeliveryFact, Os};
use data_core::rollup::cache::MemoryCostExportCache;
use data_core::rollup::{Rollup, RollupConfig};
use rust_decimal::Decimal;
use serde_json::Value;
use sqlx::types::Uuid;

use crate::writer_support::*;

pub const NOW: &str = "2026-12-14T10:00:00+07:00";

pub fn rollup(db: &TestDb) -> (Rollup, Arc<MemoryCostExportCache>) {
    let cache = Arc::new(MemoryCostExportCache::new());
    (Rollup::new(db.pool.clone(), cache.clone()), cache)
}

pub fn rollup_with(db: &TestDb, config: RollupConfig) -> (Rollup, Arc<MemoryCostExportCache>) {
    let cache = Arc::new(MemoryCostExportCache::new());
    (Rollup::new(db.pool.clone(), cache.clone()).with_config(config), cache)
}

// A delivery row in a foreign currency, priced the way the normalizer prices it: spend_usd = spend / rate to 4 places.
pub fn priced(ad: &str, campaign: &str, day: &str, hour: u8, currency: &str, spend: &str, rate: &str) -> DeliveryFact {
    let mut row = fact(ad, day, hour, spend);
    row.campaign_external_id = campaign.to_owned();
    row.original_currency = currency.to_owned();
    row.fx_rate_applied = dec(rate);
    row.spend_usd = (dec(spend) / dec(rate)).round_dp(4);
    row
}

pub fn provisional(mut row: DeliveryFact) -> DeliveryFact {
    row.fx_provisional = true;
    row
}

pub fn in_campaign(mut row: DeliveryFact, campaign: &str) -> DeliveryFact {
    row.campaign_external_id = campaign.to_owned();
    row
}

pub fn on_ios(mut row: DeliveryFact) -> DeliveryFact {
    row.os = Some(Os::Ios);
    row
}

pub async fn seed_fx(db: &TestDb, day: &str, currency: &str, rate: &str, is_override: bool) {
    sqlx::query(
        "INSERT INTO fx_daily_rates (rate_date, source_currency, target_currency, rate, provider, is_override) \
         VALUES ($1::date, 'USD', $2, $3, $4, $5)",
    )
    .bind(day)
    .bind(currency)
    .bind(dec(rate))
    .bind(if is_override { "override" } else { "vietcombank" })
    .bind(is_override)
    .execute(&db.pool)
    .await
    .unwrap();
}

pub async fn campaign_id(db: &TestDb, external_id: &str) -> Uuid {
    sqlx::query_scalar("SELECT id FROM campaigns WHERE external_id = $1")
        .bind(external_id)
        .fetch_one(&db.pool)
        .await
        .unwrap()
}

// Gives a campaign an App the way the API does: it updates the campaign row, then announces mapping.changed.
pub async fn assign_app(db: &TestDb, external_id: &str, app_id: Option<Uuid>) {
    sqlx::query("UPDATE campaigns SET app_id = $2, app_mapping_source = 'manual' WHERE external_id = $1")
        .bind(external_id)
        .bind(app_id)
        .execute(&db.pool)
        .await
        .unwrap();
}

// Links the ad to the Creative of that name (made on first use) through its own platform media row, the way
// enrichment does.
pub async fn link_creative(db: &TestDb, account: &AccountContext, ad_external_id: &str, name: &str) -> Uuid {
    let existing: Option<Uuid> = sqlx::query_scalar("SELECT id FROM creatives WHERE display_name = $1")
        .bind(name)
        .fetch_optional(&db.pool)
        .await
        .unwrap();
    let creative = match existing {
        Some(id) => id,
        None => sqlx::query_scalar("INSERT INTO creatives (display_name) VALUES ($1) RETURNING id")
            .bind(name)
            .fetch_one(&db.pool)
            .await
            .unwrap(),
    };
    let media: Uuid = sqlx::query_scalar(
        "INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, creative_id) \
         VALUES ($1, $2, $3, 'video', $4) RETURNING id",
    )
    .bind(&account.source)
    .bind(account.ad_account_id)
    .bind(format!("media-{ad_external_id}"))
    .bind(creative)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE ads SET platform_media_id = $2 WHERE external_id = $1")
        .bind(ad_external_id)
        .bind(media)
        .execute(&db.pool)
        .await
        .unwrap();
    creative
}

#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct HourlyRow {
    pub day: String,
    pub hour: i16,
    pub store_id: String,
    pub os: String,
    pub platform: String,
    pub spend_usd: Decimal,
    pub by_currency: Value,
    pub provisional: bool,
    pub impressions: i64,
    pub link_clicks: i64,
}

pub async fn hourly(db: &TestDb) -> Vec<HourlyRow> {
    sqlx::query_as(
        "SELECT g.reporting_date::text AS day, g.reporting_hour AS hour, a.store_id AS store_id, g.os, \
                g.platform_code AS platform, g.spend_usd, g.spend_original_by_ccy AS by_currency, \
                g.fx_provisional AS provisional, g.impressions, g.link_clicks \
         FROM agg_app_hourly_spend g JOIN apps a ON a.id = g.app_id \
         ORDER BY g.reporting_date, g.reporting_hour, a.store_id, g.os, g.platform_code",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

pub async fn hourly_spend(db: &TestDb) -> Vec<(String, i16, String, Decimal)> {
    hourly(db)
        .await
        .into_iter()
        .map(|row| (row.day, row.hour, row.store_id, row.spend_usd))
        .collect()
}

#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct CampaignDayRow {
    pub day: String,
    pub campaign: String,
    pub store_id: Option<String>,
    pub os: Option<String>,
    pub spend_usd: Decimal,
    pub provisional: bool,
    pub impressions: i64,
    pub click_through_installs: Option<i64>,
}

pub async fn campaign_days(db: &TestDb) -> Vec<CampaignDayRow> {
    sqlx::query_as(
        "SELECT d.reporting_date::text AS day, c.external_id AS campaign, a.store_id AS store_id, d.os, d.spend_usd, \
                d.fx_provisional AS provisional, d.impressions, d.click_through_installs \
         FROM agg_campaign_daily d JOIN campaigns c ON c.id = d.campaign_id LEFT JOIN apps a ON a.id = d.app_id \
         ORDER BY d.reporting_date, c.external_id",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

pub async fn creative_days(db: &TestDb) -> Vec<(String, String, String, String, Decimal)> {
    sqlx::query_as(
        "SELECT d.reporting_date::text, c.display_name, a.store_id, d.os, d.spend_usd \
         FROM agg_creative_daily d JOIN creatives c ON c.id = d.creative_id JOIN apps a ON a.id = d.app_id \
         ORDER BY d.reporting_date, c.display_name, a.store_id, d.os",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

pub async fn updated_at_of_hour(db: &TestDb, day: &str, hour: i16) -> DateTime<Utc> {
    sqlx::query_scalar(
        "SELECT max(updated_at) FROM agg_app_hourly_spend WHERE reporting_date = $1::date AND reporting_hour = $2",
    )
    .bind(day)
    .bind(hour)
    .fetch_one(&db.pool)
    .await
    .unwrap()
}

pub async fn fact_row(db: &TestDb, day: &str, hour: i16, ad: &str) -> (Decimal, Decimal, bool, Option<Uuid>) {
    sqlx::query_as(
        "SELECT f.spend_usd, f.fx_rate_applied, f.fx_provisional, f.app_id FROM fact_delivery_hourly f \
         JOIN ads a ON a.id = f.ad_id \
         WHERE f.reporting_date = $1::date AND f.reporting_hour = $2 AND a.external_id = $3",
    )
    .bind(day)
    .bind(hour)
    .bind(ad)
    .fetch_one(&db.pool)
    .await
    .unwrap()
}

const EVENT_ID: &str = "7a1f4b52-0c3e-4d58-9a61-2f8e5b1c9d03";
const OCCURRED_AT: &str = "2026-12-14T03:00:00.000Z";

fn event(value: Value) -> Event {
    serde_json::from_value(value).unwrap()
}

pub fn fx_updated(rate_date: &str, currency: &str, rate: &str, provider: &str) -> Event {
    event(serde_json::json!({
        "schema_version": 1,
        "type": "fx.updated",
        "event_id": EVENT_ID,
        "occurred_at": OCCURRED_AT,
        "rate_date": rate_date,
        "source_currency": currency,
        "target_currency": "USD",
        "rate": rate,
        "provider": provider,
        "provisional": false,
        "replaced_provisional": true,
    }))
}

pub fn mapping_changed(campaign: Uuid, previous: Option<Uuid>, app: Option<Uuid>) -> Event {
    event(serde_json::json!({
        "schema_version": 1,
        "type": "mapping.changed",
        "event_id": EVENT_ID,
        "occurred_at": OCCURRED_AT,
        "campaign_id": campaign.to_string(),
        "previous_app_id": previous.map(|id| id.to_string()),
        "app_id": app.map(|id| id.to_string()),
        "app_mapping_source": "manual",
    }))
}

pub fn cohort_completed(app: Uuid) -> Event {
    event(serde_json::json!({
        "schema_version": 1,
        "type": "cohort.batch.completed",
        "event_id": EVENT_ID,
        "occurred_at": OCCURRED_AT,
        "batch": "cohort_maturity",
        "install_dates": {"from": "2026-12-01", "to": "2026-12-07"},
        "app_ids": [app.to_string()],
    }))
}

// The spend.revised events the writer left in the outbox, oldest first.
pub async fn outbox_events(db: &TestDb) -> Vec<Event> {
    let payloads: Vec<Value> = sqlx::query_scalar("SELECT payload FROM event_outbox ORDER BY id")
        .fetch_all(&db.pool)
        .await
        .unwrap();
    payloads.into_iter().map(event).collect()
}

pub fn spend_revised(account: &AccountContext, day: &str, app: Uuid) -> Event {
    event(serde_json::json!({
        "schema_version": 1,
        "type": "spend.revised",
        "event_id": EVENT_ID,
        "occurred_at": OCCURRED_AT,
        "reporting_date": day,
        "platform_code": account.source,
        "ad_account_id": account.ad_account_id.expect("a seeded account").to_string(),
        "app_ids": [app.to_string()],
        "old_spend_usd": "1",
        "new_spend_usd": "2",
    }))
}
