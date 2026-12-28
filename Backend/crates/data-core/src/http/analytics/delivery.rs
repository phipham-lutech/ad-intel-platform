use chrono::NaiveDate;
use rust_decimal::Decimal;
use sqlx::postgres::PgArguments;
use sqlx::query::QueryAs;
use sqlx::types::Uuid;
use sqlx::{FromRow, PgConnection, PgPool, Postgres};

use super::error::ApiError;
use super::evaluation::UnitKey;
use super::input::{Lookback, Scope, Window};
use crate::metrics::{DeliveryTotals, Reading};

pub type Query<'q, O> = QueryAs<'q, Postgres, O, PgArguments>;

// Binds $1 App Scope, $2 OS, $3 Ad Platform, $4 first and $5 last Reporting Date, the order every analytics
// statement in this module tree expects. A NULL OS or Ad Platform means "no filter".
pub fn with_scope<'q, O>(query: Query<'q, O>, scope: &'q Scope, window: Window) -> Query<'q, O> {
    query
        .bind(&scope.app_ids[..])
        .bind(scope.os)
        .bind(scope.platform.as_deref())
        .bind(window.from)
        .bind(window.to)
}

// $1..$5 of with_scope against the daily Campaign rollup.
pub const DAILY_SCOPE: &str = "d.app_id = ANY($1) AND ($2::text IS NULL OR d.os = $2) \
     AND ($3::text IS NULL OR d.platform_code = $3) AND d.reporting_date BETWEEN $4 AND $5";

// The Ad Platform side of the numerators and denominators, summed. A count the Ad Platform does not report stays NULL
// (nothing in the group reports it) and reads as Pending; the always reported columns are NOT NULL in the rollup.
const SUMS: &str = "coalesce(sum(d.spend_usd), 0) AS spend_usd, coalesce(sum(d.impressions), 0) AS impressions, \
     coalesce(sum(d.link_clicks), 0) AS link_clicks, sum(d.click_through_installs) AS click_through_installs, \
     sum(d.view_through_installs) AS view_through_installs, sum(d.hook_views) AS hook_views";

#[derive(Debug, Clone, Copy, PartialEq, Eq, FromRow)]
pub struct DeliveryCell {
    pub spend_usd: Decimal,
    pub impressions: Decimal,
    pub link_clicks: Decimal,
    pub click_through_installs: Option<Decimal>,
    pub view_through_installs: Option<Decimal>,
    pub hook_views: Option<Decimal>,
}

impl DeliveryCell {
    pub const EMPTY: Self = Self {
        spend_usd: Decimal::ZERO,
        impressions: Decimal::ZERO,
        link_clicks: Decimal::ZERO,
        click_through_installs: None,
        view_through_installs: None,
        hook_views: None,
    };

    // Cells are summed before any metric is divided (spec 7.2). A count only some cells report is the sum of those.
    pub fn merge(&mut self, other: &Self) {
        self.spend_usd += other.spend_usd;
        self.impressions += other.impressions;
        self.link_clicks += other.link_clicks;
        self.click_through_installs = add_reported(self.click_through_installs, other.click_through_installs);
        self.view_through_installs = add_reported(self.view_through_installs, other.view_through_installs);
        self.hook_views = add_reported(self.hook_views, other.hook_views);
    }

    pub fn totals(&self) -> DeliveryTotals {
        DeliveryTotals {
            spend_usd: Reading::Known(self.spend_usd),
            impressions: Reading::Known(self.impressions),
            link_clicks: Reading::Known(self.link_clicks),
            click_through_installs: Reading::from_option(self.click_through_installs),
            view_through_installs: Reading::from_option(self.view_through_installs),
            hook_views: Reading::from_option(self.hook_views),
        }
    }
}

fn add_reported(left: Option<Decimal>, right: Option<Decimal>) -> Option<Decimal> {
    match (left, right) {
        (Some(a), Some(b)) => Some(a + b),
        (one, other) => one.or(other),
    }
}

#[derive(Debug, Clone, FromRow)]
pub struct CampaignDelivery {
    pub campaign_id: Uuid,
    pub name: String,
    pub platform_code: String,
    pub app_id: Uuid,
    pub os: String,
    pub spend_usd: Decimal,
    pub impressions: Decimal,
}

impl CampaignDelivery {
    // The figures the statement does not read are Pending, so a metric that needs one can never come out as a number.
    pub fn totals(&self) -> DeliveryTotals {
        DeliveryTotals {
            spend_usd: Reading::Known(self.spend_usd),
            impressions: Reading::Known(self.impressions),
            ..DeliveryTotals::PENDING
        }
    }
}

// One row per Campaign with Delivery in the range, App and OS taken from the Campaign's current App. The join keeps
// the rows inside the App Scope even when a rollup row of a Campaign that has since moved Apps is still around. The
// Campaign list shows no other Delivery figure than these two, and summing the rest for every Campaign took longer than
// all other work of the statement.
pub async fn campaigns(pool: &PgPool, scope: &Scope, window: Window) -> Result<Vec<CampaignDelivery>, ApiError> {
    let sql = format!(
        "WITH g AS (SELECT d.campaign_id, sum(d.spend_usd) AS spend_usd, sum(d.impressions) AS impressions \
                    FROM agg_campaign_daily d WHERE {DAILY_SCOPE} GROUP BY d.campaign_id) \
         SELECT g.campaign_id, c.name, c.platform_code, c.app_id, a.os, g.spend_usd, g.impressions \
         FROM g JOIN campaigns c ON c.id = g.campaign_id JOIN apps a ON a.id = c.app_id \
         WHERE c.app_id = ANY($1)"
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window).fetch_all(pool).await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct DayPlatformDelivery {
    pub reporting_date: NaiveDate,
    pub platform_code: String,
    #[sqlx(flatten)]
    pub cell: DeliveryCell,
}

pub async fn by_day_and_platform(
    connection: &mut PgConnection,
    scope: &Scope,
    window: Window,
) -> Result<Vec<DayPlatformDelivery>, ApiError> {
    let sql = format!(
        "SELECT d.reporting_date, d.platform_code, {SUMS} FROM agg_campaign_daily d WHERE {DAILY_SCOPE} \
         GROUP BY d.reporting_date, d.platform_code ORDER BY d.reporting_date, d.platform_code"
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .fetch_all(connection)
        .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct DayDelivery {
    pub reporting_date: NaiveDate,
    #[sqlx(flatten)]
    pub cell: DeliveryCell,
}

pub async fn campaign_by_day(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    campaign_id: Uuid,
) -> Result<Vec<DayDelivery>, ApiError> {
    let sql = format!(
        "SELECT d.reporting_date, {SUMS} FROM agg_campaign_daily d WHERE {DAILY_SCOPE} AND d.campaign_id = $6 \
         GROUP BY d.reporting_date ORDER BY d.reporting_date"
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .bind(campaign_id)
        .fetch_all(pool)
        .await?)
}

// Kept by Ad Platform because a Creative's Hook Rate cannot be taken over platforms that count hook views differently.
pub async fn creative_by_day_and_platform(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    creative_id: Uuid,
) -> Result<Vec<DayPlatformDelivery>, ApiError> {
    let sql = format!(
        "SELECT d.reporting_date, d.platform_code, {SUMS} FROM agg_creative_daily d \
         WHERE {DAILY_SCOPE} AND d.creative_id = $6 \
         GROUP BY d.reporting_date, d.platform_code ORDER BY d.reporting_date, d.platform_code"
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .bind(creative_id)
        .fetch_all(pool)
        .await?)
}

// What a Creative spent inside the range, over every Ad Platform, App and OS the scope allows. None when the Creative
// has no Delivery row there.
pub async fn creative_total(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    creative_id: Uuid,
) -> Result<Option<DeliveryCell>, ApiError> {
    let sql = format!(
        "SELECT {SUMS} FROM agg_creative_daily d WHERE {DAILY_SCOPE} AND d.creative_id = $6 HAVING count(*) > 0"
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .bind(creative_id)
        .fetch_optional(pool)
        .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct CreativeDelivery {
    pub creative_id: Uuid,
    pub platform_code: String,
    pub app_id: Uuid,
    pub os: String,
    #[sqlx(flatten)]
    pub cell: DeliveryCell,
}

// One row per Evaluation unit of a Creative: Creative, Ad Platform, App and OS (the grain of agg_creative_daily).
// Creatives that carry every Attribute filter come out of the same statement; $6 and $7 are the Attribute names and
// values, matched against the Attribute of the winning source.
pub async fn creatives(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    attributes: &[(String, String)],
) -> Result<Vec<CreativeDelivery>, ApiError> {
    let sql = format!(
        "SELECT d.creative_id, d.platform_code, d.app_id, d.os, {SUMS} FROM agg_creative_daily d WHERE {DAILY_SCOPE} \
           AND NOT EXISTS ( \
             SELECT 1 FROM unnest($6::text[], $7::text[]) AS want (attribute, value) \
             WHERE NOT EXISTS ( \
               SELECT 1 FROM creative_attributes_effective e \
               WHERE e.creative_id = d.creative_id AND e.attribute = want.attribute AND e.value = want.value)) \
         GROUP BY d.creative_id, d.platform_code, d.app_id, d.os"
    );
    let names: Vec<&str> = attributes.iter().map(|(name, _)| name.as_str()).collect();
    let values: Vec<&str> = attributes.iter().map(|(_, value)| value.as_str()).collect();
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .bind(names)
        .bind(values)
        .fetch_all(pool)
        .await?)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, FromRow)]
pub struct Cumulative {
    pub spend_usd: Decimal,
    pub active_days: i64,
}

// What a Campaign spent in the Evaluation job's lookback ending on the eval date, and its days with Spend there: the
// inputs of Gates G1 and G2, measured over the same rows and with the same rules as the job (eval/job/measure.rs).
pub async fn campaign_cumulative(pool: &PgPool, unit: &UnitKey, lookback: Lookback) -> Result<Cumulative, ApiError> {
    Ok(sqlx::query_as(
        "SELECT coalesce(sum(d.spend_usd), 0) AS spend_usd, count(*) FILTER (WHERE d.spend_usd > 0) AS active_days \
         FROM agg_campaign_daily d \
         WHERE d.campaign_id = $1 AND d.app_id = $2 AND d.os = $3 AND d.reporting_date BETWEEN $4 AND $5",
    )
    .bind(unit.subject_id)
    .bind(unit.app_id)
    .bind(&unit.os)
    .bind(lookback.from)
    .bind(lookback.until)
    .fetch_one(pool)
    .await?)
}
