use chrono::{DateTime, Utc};
use contracts::analytics_daily_report_v1::Freshness;
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::super::error::ApiError;
use super::super::input::Window;
use super::super::output;

// The watermark kinds a report's numbers come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Kinds {
    pub delivery: &'static str,
    pub cohort: &'static str,
}

pub const HOURLY: Kinds = Kinds {
    delivery: "delivery",
    cohort: "cohort",
};

pub const BY_COUNTRY: Kinds = Kinds {
    delivery: "delivery_country",
    cohort: "cohort_country",
};

// When the numbers were last checked against their source: the newest successful pull recorded in the watermarks.
// A watermark moves on every pull that succeeds, while a fact row's observed_at only moves when a value changed, so a
// quiet hour would otherwise look stale. Delivery reads the Ad Accounts' pulls of the range's days; Adjust pulls the
// Cohorts of an App as a whole, so its time is the App's latest pull whatever the range.
pub async fn freshness(
    pool: &PgPool,
    kinds: Kinds,
    ad_accounts: &[Uuid],
    app_ids: &[Uuid],
    window: Window,
) -> Result<Freshness, ApiError> {
    let delivery: Option<DateTime<Utc>> = sqlx::query_scalar(
        "SELECT max(greatest(w.last_synced_at, w.checked_at)) FROM ingestion_watermarks w \
         WHERE w.ad_account_id = ANY($1) AND w.kind = $4 AND w.status = 'ok' \
           AND w.reporting_date BETWEEN $2 AND $3",
    )
    .bind(ad_accounts)
    .bind(window.from)
    .bind(window.to)
    .bind(kinds.delivery)
    .fetch_one(pool)
    .await?;
    let cohort: Option<DateTime<Utc>> = sqlx::query_scalar(
        "SELECT max(greatest(w.last_synced_at, w.checked_at)) FROM ingestion_watermarks w \
         JOIN adjust_app_map m ON m.adjust_app_token = w.adjust_app_token \
         WHERE m.app_id = ANY($1) AND w.source = 'adjust' AND w.kind = $2 AND w.status = 'ok'",
    )
    .bind(app_ids)
    .bind(kinds.cohort)
    .fetch_one(pool)
    .await?;
    Ok(Freshness {
        delivery_synced_at: delivery.map(output::timestamp).transpose()?,
        cohort_synced_at: cohort.map(output::timestamp).transpose()?,
    })
}
