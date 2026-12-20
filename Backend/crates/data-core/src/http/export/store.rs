use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use sqlx::PgPool;

use super::error::ExportError;

// Spend is read from the delivery fact, not the rollup: the rollup has no campaign dimension. The fact keeps the
// original currency per row, so each campaign is summed in its own currency and never converted.
const CAMPAIGN_COST_SQL: &str = "\
SELECT f.platform_code, c.id::text, c.name, f.original_currency, sum(f.spend_original) \
FROM fact_delivery_hourly f \
JOIN apps a ON a.id = f.app_id \
JOIN campaigns c ON c.id = f.campaign_id \
WHERE a.store_id = $1 AND f.platform_code = ANY($2) AND f.reporting_date BETWEEN $3 AND $4 \
GROUP BY f.platform_code, c.id, c.name, f.original_currency \
ORDER BY f.platform_code, c.name, c.id, f.original_currency";

const DATA_AS_OF_SQL: &str = "\
SELECT max(f.observed_at) \
FROM fact_delivery_hourly f \
JOIN apps a ON a.id = f.app_id \
WHERE a.store_id = $1 AND f.platform_code = ANY($2) AND f.reporting_date BETWEEN $3 AND $4";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CampaignCostRow {
    pub platform: String,
    pub campaign_id: String,
    pub name: String,
    pub currency: String,
    pub cost: Decimal,
}

pub async fn read_campaign_costs(
    pool: &PgPool,
    store_id: &str,
    platforms: &[String],
    from: NaiveDate,
    to: NaiveDate,
) -> Result<Vec<CampaignCostRow>, ExportError> {
    let rows: Vec<(String, String, String, String, Decimal)> = sqlx::query_as(CAMPAIGN_COST_SQL)
        .bind(store_id)
        .bind(platforms)
        .bind(from)
        .bind(to)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .into_iter()
        .map(|(platform, campaign_id, name, currency, cost)| CampaignCostRow {
            platform,
            campaign_id,
            name,
            currency,
            cost,
        })
        .collect())
}

pub async fn read_data_as_of(
    pool: &PgPool,
    store_id: &str,
    platforms: &[String],
    from: NaiveDate,
    to: NaiveDate,
) -> Result<Option<DateTime<Utc>>, ExportError> {
    let value: Option<DateTime<Utc>> = sqlx::query_scalar(DATA_AS_OF_SQL)
        .bind(store_id)
        .bind(platforms)
        .bind(from)
        .bind(to)
        .fetch_one(pool)
        .await?;
    Ok(value)
}
