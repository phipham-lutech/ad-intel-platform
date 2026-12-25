use std::collections::{BTreeMap, BTreeSet};

use axum::Json;
use axum::extract::State;
use chrono::NaiveDate;
use contracts::analytics_creative_detail_v1::{
    AnalyticsCreativeDetail, AnalyticsCreativeDetailQuery, CreativeAd, CreativeCampaign, PlatformHookRate,
};
use contracts::common_v1::ExternalId;
use rust_decimal::Decimal;
use sqlx::types::Uuid;
use sqlx::{FromRow, PgPool};

use super::AnalyticsState;
use super::delivery;
use super::error::ApiError;
use super::input::{Body, Scope, Window, parse_uuid};
use super::output;
use super::overview::schema_version;
use super::report::cohort::{self, CohortSource, InstallDay};
use super::report::figures::{self, Tally};
use super::report::freshness::{HOURLY, freshness};
use super::report::platforms::ByPlatform;
use super::report::subject::{self, LINKED_MEDIA_IDS};
use crate::metrics::{self, Derived};
use crate::writer::config::reporting_today;

const MAX_ROWS: i64 = 200;
const MAX_CAMPAIGNS: i64 = 2000;

// POST /internal/analytics/creative-detail: what a Creative did over the range, which Campaigns and Ads ran it, and
// the days it ran. The totals read the Creative rollup, as the Creative list does; the split by Campaign and Ad reads
// the hourly facts, which the rollup does not keep at that grain.
pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsCreativeDetailQuery>,
) -> Result<Json<AnalyticsCreativeDetail>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, None, None)?;
    let creative_id = parse_uuid(&query.creative_id, "creative_id")?;
    if scope.is_empty() {
        return Err(ApiError::NotFound);
    }
    let pool = &state.pool;
    let today = reporting_today((state.clock)());
    let head = subject::creative(pool, &scope, window, creative_id)
        .await?
        .ok_or(ApiError::NotFound)?;
    let (delivered, install_days, span, campaigns, ads, freshness) = tokio::try_join!(
        delivery::creative_by_day_and_platform(pool, &scope, window, creative_id),
        cohort::install_days(pool, CohortSource::Creative(creative_id), &scope.app_ids, window, today),
        span(pool, &scope, creative_id),
        campaigns(pool, &scope, window, creative_id),
        ads(pool, &scope, window, creative_id),
        freshness(pool, HOURLY, &head.ad_accounts, &head.app_ids, window),
    )?;

    let delivered = ByPlatform::fold(delivered);
    let days = &delivered.days;
    let installs: BTreeMap<NaiveDate, InstallDay> = install_days
        .into_iter()
        .map(|((_, day), cohort)| (day, cohort))
        .collect();
    let mut totals = Tally::default();
    let every_day: BTreeSet<NaiveDate> = days.keys().chain(installs.keys()).copied().collect();
    for day in &every_day {
        totals.add(days.get(day), installs.get(day));
    }
    // Hook views are counted per Ad Platform, so a Creative on several of them has no Hook Rate of its own.
    let video = head.video && !delivered.is_mixed();
    let hook_rate_percent = figures::hook_rate(&totals.delivery(), video, metrics::hook_rate);

    Ok(Json(AnalyticsCreativeDetail {
        schema_version: schema_version()?,
        creative_id: query.creative_id,
        first_delivery_date: span.first.map(output::calendar_date).transpose()?,
        last_delivery_date: span.last.map(output::calendar_date).transpose()?,
        last_synced_at: freshness.delivery_synced_at,
        delivery: totals.daily_figures(video, None)?,
        hook_rate_percent: figures::derived(hook_rate_percent)?,
        hook_rate_by_platform: output::list(hook_rate_by_platform(&delivered, head.video)?)?,
        campaigns: output::list(campaigns)?,
        ads: output::list(ads)?,
    }))
}

// The Hook Rate of each Ad Platform, only for a Creative that ran on more than one. A platform whose hook views were
// never reported has no rate rather than a Pending one, as in the other reports.
fn hook_rate_by_platform(delivered: &ByPlatform, video: bool) -> Result<Vec<PlatformHookRate>, ApiError> {
    if !delivered.is_mixed() {
        return Ok(Vec::new());
    }
    let rows = delivered
        .platforms()
        .iter()
        .map(|(platform, cell)| (platform.as_str(), cell.totals()));
    metrics::hook_rates_by_platform(rows)
        .into_iter()
        .map(|(platform, rate)| {
            let rate = match rate {
                Derived::Pending => Derived::None,
                _ if !video => Derived::None,
                other => other,
            };
            Ok(PlatformHookRate {
                platform_code: output::platform_code(platform)?,
                hook_rate_percent: figures::derived(rate)?,
            })
        })
        .collect()
}

#[derive(Debug, FromRow)]
struct Span {
    first: Option<NaiveDate>,
    last: Option<NaiveDate>,
}

// The first and last day the Creative had Delivery inside the App Scope, whatever the range.
async fn span(pool: &PgPool, scope: &Scope, creative_id: Uuid) -> Result<Span, ApiError> {
    Ok(sqlx::query_as(
        "SELECT min(d.reporting_date) AS first, max(d.reporting_date) AS last FROM agg_creative_daily d \
         WHERE d.creative_id = $1 AND d.app_id = ANY($2)",
    )
    .bind(creative_id)
    .bind(&scope.app_ids[..])
    .fetch_one(pool)
    .await?)
}

// The Ads that show one of the Creative's Platform Media.
fn shown_ads() -> String {
    format!(
        "WITH shown AS MATERIALIZED (SELECT a.id, a.external_id, a.name, a.status, a.campaign_id FROM ads a \
           WHERE a.platform_media_id = ANY({LINKED_MEDIA_IDS}))"
    )
}

// The hourly facts of those Ads in the range and the App Scope, with the Campaign and its current App. An Ad never
// changes Campaign, so naming the Campaigns first loses nothing and lets the (campaign_id, reporting_date) index answer
// instead of a read of every fact in the range.
const FACTS_OF_SHOWN_ADS: &str = "fact_delivery_hourly f JOIN shown a ON a.id = f.ad_id \
     JOIN campaigns c ON c.id = f.campaign_id JOIN apps ap ON ap.id = c.app_id \
     WHERE f.campaign_id = ANY(ARRAY(SELECT DISTINCT campaign_id FROM shown)) \
       AND f.app_id = ANY($2) AND c.app_id = ANY($2) AND f.reporting_date BETWEEN $3 AND $4";

#[derive(Debug, FromRow)]
struct CampaignSpend {
    campaign_id: Uuid,
    name: String,
    platform_code: String,
    app_id: Uuid,
    os: String,
    status: String,
    spend_usd: Decimal,
    impressions: Decimal,
}

async fn campaigns(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    creative_id: Uuid,
) -> Result<Vec<CreativeCampaign>, ApiError> {
    let sql = format!(
        "{} SELECT c.id AS campaign_id, c.name, c.platform_code, c.app_id, ap.os, c.status, \
                sum(f.spend_usd) AS spend_usd, sum(f.impressions)::numeric AS impressions \
         FROM {FACTS_OF_SHOWN_ADS} \
         GROUP BY c.id, c.name, c.platform_code, c.app_id, ap.os, c.status \
         ORDER BY sum(f.spend_usd) DESC, c.id LIMIT $5",
        shown_ads()
    );
    let rows: Vec<CampaignSpend> = sqlx::query_as(&sql)
        .bind(creative_id)
        .bind(&scope.app_ids[..])
        .bind(window.from)
        .bind(window.to)
        .bind(MAX_CAMPAIGNS)
        .fetch_all(pool)
        .await?;
    rows.into_iter()
        .map(|row| {
            Ok(CreativeCampaign {
                campaign_id: output::uuid(row.campaign_id)?,
                name: output::name::<512>(&row.name, &row.campaign_id.to_string())?,
                platform_code: output::platform_code(&row.platform_code)?,
                app_id: output::uuid(row.app_id)?,
                os: output::closed_required(&row.os, "OS")?,
                status: output::name::<64>(&row.status, "unknown")?,
                spend_usd: output::money(row.spend_usd)?,
                impressions: output::count_value(row.impressions)?,
            })
        })
        .collect()
}

#[derive(Debug, FromRow)]
struct AdSpend {
    ad_id: Uuid,
    external_id: String,
    name: String,
    status: String,
    campaign_id: Uuid,
    campaign_name: String,
    spend_usd: Decimal,
}

async fn ads(pool: &PgPool, scope: &Scope, window: Window, creative_id: Uuid) -> Result<Vec<CreativeAd>, ApiError> {
    let sql = format!(
        "{} SELECT a.id AS ad_id, a.external_id, a.name, a.status, c.id AS campaign_id, c.name AS campaign_name, \
                sum(f.spend_usd) AS spend_usd \
         FROM {FACTS_OF_SHOWN_ADS} GROUP BY a.id, a.external_id, a.name, a.status, c.id, c.name \
         ORDER BY sum(f.spend_usd) DESC, a.id LIMIT $5",
        shown_ads()
    );
    let rows: Vec<AdSpend> = sqlx::query_as(&sql)
        .bind(creative_id)
        .bind(&scope.app_ids[..])
        .bind(window.from)
        .bind(window.to)
        .bind(MAX_ROWS)
        .fetch_all(pool)
        .await?;
    rows.into_iter()
        .map(|row| {
            Ok(CreativeAd {
                ad_id: output::uuid(row.ad_id)?,
                external_id: ExternalId::try_from(row.external_id).map_err(ApiError::contract)?,
                name: output::name::<512>(&row.name, &row.ad_id.to_string())?,
                status: output::name::<64>(&row.status, "unknown")?,
                campaign_id: output::uuid(row.campaign_id)?,
                campaign_name: output::name::<512>(&row.campaign_name, &row.campaign_id.to_string())?,
                spend_usd: output::money(row.spend_usd)?,
            })
        })
        .collect()
}
