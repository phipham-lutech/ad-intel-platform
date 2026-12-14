use std::collections::BTreeMap;

use chrono::{DateTime, NaiveDate, Utc};
use rust_decimal::Decimal;
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::error::ExportError;
use super::params::{Granularity, OsFilter};

#[derive(Debug, Clone)]
pub struct SpendRow {
    pub date: NaiveDate,
    pub hour: Option<i16>,
    pub platform: String,
    pub spend_usd: Decimal,
    pub fx_provisional: bool,
}

#[derive(Debug, Default)]
pub struct SpendRead {
    pub rows: Vec<SpendRow>,
    pub updated_at: Option<DateTime<Utc>>,
}

pub async fn find_apps(pool: &PgPool, bundle_id: &str, os: OsFilter) -> Result<Vec<Uuid>, ExportError> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, os FROM apps WHERE bundle_id = $1 ORDER BY os")
        .bind(bundle_id)
        .fetch_all(pool)
        .await?;
    Ok(rows
        .into_iter()
        .filter(|(_, row_os)| os.matches(row_os))
        .map(|(id, _)| id)
        .collect())
}

const DAILY_SQL: &str = "\
SELECT reporting_date, NULL::smallint AS reporting_hour, platform_code, sum(spend_usd) AS spend_usd, \
       bool_or(fx_provisional) AS fx_provisional, max(updated_at) AS updated_at \
FROM agg_app_hourly_spend \
WHERE app_id = ANY($1) AND reporting_date BETWEEN $2 AND $3 \
GROUP BY reporting_date, platform_code, os";

const HOURLY_SQL: &str = "\
SELECT reporting_date, reporting_hour, platform_code, spend_usd, fx_provisional, updated_at \
FROM agg_app_hourly_spend \
WHERE app_id = ANY($1) AND reporting_date BETWEEN $2 AND $3";

type SpendRecord = (NaiveDate, Option<i16>, String, Decimal, bool, DateTime<Utc>);

pub async fn read_spend(
    pool: &PgPool,
    app_ids: &[Uuid],
    from: NaiveDate,
    to: NaiveDate,
    granularity: Granularity,
) -> Result<SpendRead, ExportError> {
    let sql = match granularity {
        Granularity::Daily => DAILY_SQL,
        Granularity::Hourly => HOURLY_SQL,
    };
    let records: Vec<SpendRecord> = sqlx::query_as(sql)
        .bind(app_ids)
        .bind(from)
        .bind(to)
        .fetch_all(pool)
        .await?;
    let mut read = SpendRead::default();
    for (date, hour, platform, spend_usd, fx_provisional, updated_at) in records {
        read.updated_at = read.updated_at.max(Some(updated_at));
        read.rows.push(SpendRow {
            date,
            hour,
            platform,
            spend_usd,
            fx_provisional,
        });
    }
    Ok(read)
}

const VND_PAIR: &str = "((source_currency = 'USD' AND target_currency = 'VND') \
     OR (source_currency = 'VND' AND target_currency = 'USD'))";

// Official VND per USD rates of the range, plus the latest one before it. The migration stores the pair as USD to
// VND while events.v1 labels the same number VND to USD, so both are read and the documented one wins a tie. A day
// with no row of its own takes the nearest earlier rate and counts as provisional (spec 7.1b), resolved here and
// never stored.
pub async fn read_vnd_rates(
    pool: &PgPool,
    from: NaiveDate,
    to: NaiveDate,
) -> Result<BTreeMap<NaiveDate, Decimal>, ExportError> {
    let in_range = format!(
        "SELECT DISTINCT ON (rate_date) rate_date, rate FROM fx_effective_rates \
         WHERE {VND_PAIR} AND rate_date BETWEEN $1 AND $2 \
         ORDER BY rate_date, (source_currency = 'USD') DESC"
    );
    let before = format!(
        "SELECT rate_date, rate FROM fx_effective_rates \
         WHERE {VND_PAIR} AND rate_date < $1 \
         ORDER BY rate_date DESC, (source_currency = 'USD') DESC LIMIT 1"
    );
    let rates: Vec<(NaiveDate, Decimal)> = sqlx::query_as(&in_range).bind(from).bind(to).fetch_all(pool).await?;
    let earlier: Option<(NaiveDate, Decimal)> = sqlx::query_as(&before).bind(from).fetch_optional(pool).await?;
    Ok(rates.into_iter().chain(earlier).collect())
}

// Reporting Hours of the range that are held back by an Anomaly Hold or still a Gap, on any Ad Account that runs a
// Campaign of the requested Apps. An hour counts once however many accounts hold it.
// Unlike Data Health, `pending` hours (not pulled yet, the normal lag of the current hours) are not counted, and
// untracked accounts are kept: the field warns finance that spend they are exporting may still change, not that a
// pull is late, and spend already exported from an account that was untracked since can still be held back.
pub async fn count_pending_hours(
    pool: &PgPool,
    app_ids: &[Uuid],
    from: NaiveDate,
    to: NaiveDate,
) -> Result<i64, ExportError> {
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM ( \
           SELECT DISTINCT w.reporting_date, w.reporting_hour \
           FROM ingestion_watermarks w \
           WHERE w.kind = 'delivery' AND w.status IN ('gap_retrying', 'anomaly_hold') \
             AND w.reporting_date BETWEEN $2 AND $3 \
             AND w.ad_account_id IN (SELECT c.ad_account_id FROM campaigns c WHERE c.app_id = ANY($1)) \
         ) pending",
    )
    .bind(app_ids)
    .bind(from)
    .bind(to)
    .fetch_one(pool)
    .await?;
    Ok(count)
}
