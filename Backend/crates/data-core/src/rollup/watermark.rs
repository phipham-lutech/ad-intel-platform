use chrono::{DateTime, Utc};
use sqlx::PgPool;

// The rollup tracks one source: the hourly delivery fact. Its watermark is the newest `observed_at` already rolled up.
pub(super) const FACT_DELIVERY_HOURLY: &str = "fact_delivery_hourly";

pub(super) async fn read(pool: &PgPool) -> Result<Option<DateTime<Utc>>, sqlx::Error> {
    sqlx::query_scalar("SELECT observed_through FROM rollup_watermarks WHERE name = $1")
        .bind(FACT_DELIVERY_HOURLY)
        .fetch_optional(pool)
        .await
}

// Moves the watermark forward, never back: two passes that finish out of order cannot lose progress. It never passes
// the database clock either: the writer stamps rows with now(), so a stamp in the future can only be bad data, and a
// watermark taken from it would hide every row written until the clock caught up.
pub(super) async fn advance(pool: &PgPool, observed_through: DateTime<Utc>) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO rollup_watermarks (name, observed_through) VALUES ($1, LEAST($2, now())) \
         ON CONFLICT (name) DO UPDATE SET \
           observed_through = GREATEST(rollup_watermarks.observed_through, LEAST(EXCLUDED.observed_through, now())), \
           updated_at = now()",
    )
    .bind(FACT_DELIVERY_HOURLY)
    .bind(observed_through)
    .execute(pool)
    .await?;
    Ok(())
}
