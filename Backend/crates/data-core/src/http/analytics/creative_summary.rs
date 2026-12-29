use axum::Json;
use axum::extract::State;
use chrono::NaiveDate;
use contracts::analytics_creative_summary_v1::{AnalyticsCreativeSummary, AnalyticsCreativeSummaryQuery};
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::AnalyticsState;
use super::delivery::{DAILY_SCOPE, with_scope};
use super::error::ApiError;
use super::input::{Body, Scope, Window};
use super::output;
use super::overview::schema_version;

pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsCreativeSummaryQuery>,
) -> Result<Json<AnalyticsCreativeSummary>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, query.os, query.platform_code.as_ref())?;
    if scope.is_empty() {
        return Ok(Json(answer(0, 0, 0, None)?));
    }
    let pool = &state.pool;
    let delivered = delivered(pool, &scope, window).await?;
    let latest = delivered.iter().map(|(_, last)| *last).max();
    let ids: Vec<Uuid> = delivered.into_iter().map(|(id, _)| id).collect();
    let (ai_attributed, multi_campaign) =
        tokio::try_join!(ai_attributed(pool, &ids), multi_campaign(pool, &scope, window, &ids))?;
    let creatives = i64::try_from(ids.len()).map_err(ApiError::contract)?;
    Ok(Json(answer(creatives, ai_attributed, multi_campaign, latest)?))
}

fn answer(
    creatives: i64,
    ai_attributed: i64,
    multi_campaign: i64,
    latest: Option<NaiveDate>,
) -> Result<AnalyticsCreativeSummary, ApiError> {
    Ok(AnalyticsCreativeSummary {
        schema_version: schema_version()?,
        creatives: output::count_i64(creatives)?,
        ai_attributed: output::count_i64(ai_attributed)?,
        multi_campaign: output::count_i64(multi_campaign)?,
        latest_delivery_date: latest.map(output::calendar_date).transpose()?,
    })
}

// Each Creative with Delivery in the range and its last day of it.
async fn delivered(pool: &PgPool, scope: &Scope, window: Window) -> Result<Vec<(Uuid, NaiveDate)>, ApiError> {
    let sql = format!(
        "SELECT d.creative_id, max(d.reporting_date) FROM agg_creative_daily d WHERE {DAILY_SCOPE} \
         GROUP BY d.creative_id"
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window).fetch_all(pool).await?)
}

async fn ai_attributed(pool: &PgPool, ids: &[Uuid]) -> Result<i64, ApiError> {
    Ok(sqlx::query_scalar(
        "SELECT count(DISTINCT e.creative_id) FROM creative_attributes_effective e \
         WHERE e.source = 'ai' AND e.creative_id = ANY($1)",
    )
    .bind(ids)
    .fetch_one(pool)
    .await?)
}

// Only the hourly facts keep the Campaign of a Creative's Delivery, and reading a month of them takes seconds. So the
// Creatives with Ads in one Campaign are dropped first, and each Campaign left is probed for one fact row in range.
// Fact rows carry no OS, so it is the App's, as in the rollup.
async fn multi_campaign(pool: &PgPool, scope: &Scope, window: Window, ids: &[Uuid]) -> Result<i64, ApiError> {
    Ok(with_scope(
        sqlx::query_as::<_, (i64,)>(
            "WITH pairs AS MATERIALIZED ( \
               SELECT pm.creative_id, a.campaign_id, array_agg(a.id) AS ads, \
                      count(*) OVER (PARTITION BY pm.creative_id) AS campaigns \
               FROM platform_media pm JOIN ads a ON a.platform_media_id = pm.id \
               WHERE pm.creative_id = ANY($6) GROUP BY pm.creative_id, a.campaign_id) \
             SELECT count(*) FROM ( \
               SELECT p.creative_id FROM pairs p \
               WHERE p.campaigns > 1 AND EXISTS ( \
                 SELECT 1 FROM unnest(p.ads) AS u(ad_id) \
                 CROSS JOIN LATERAL ( \
                   SELECT 1 FROM fact_delivery_hourly x \
                   WHERE x.campaign_id = p.campaign_id AND x.ad_id = u.ad_id AND x.reporting_date BETWEEN $4 AND $5 \
                     AND x.app_id = ANY(ARRAY(SELECT ap.id FROM apps ap \
                                              WHERE ap.id = ANY($1) AND ($2::text IS NULL OR ap.os = $2))) \
                     AND ($3::text IS NULL OR x.platform_code = $3) \
                   LIMIT 1) f) \
               GROUP BY p.creative_id HAVING count(*) > 1) z",
        ),
        scope,
        window,
    )
    .bind(ids)
    .fetch_one(pool)
    .await?
    .0)
}
