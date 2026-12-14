use chrono::{DateTime, Utc};
use sqlx::PgPool;

// The rollup tracks one source: the hourly delivery fact. Its watermark is the newest `observed_at` already rolled up.
pub(super) const FACT_DELIVERY_HOURLY: &str = "fact_delivery_hourly";

pub(super) async fn read(pool: &PgPool) -> Result<Option<DateTime<Utc>>, sqlx::Error> {
    sqlx::query_scalar("SELECT observed_through FROM rollup_watermarks WHERE source_table = $1")
        .bind(FACT_DELIVERY_HOURLY)
        .fetch_optional(pool)
        .await
}

// Moves the watermark forward, never back: two passes that finish out of order cannot lose progress. It never passes
// the database clock either: the writer stamps rows with now(), so a stamp in the future can only be bad data, and a
// watermark taken from it would hide every row written until the clock caught up.
//
// Nor does it pass the start of the oldest transaction still open on this database: a writer stamps its rows with the
// time its transaction started, so rows of a transaction that runs longer than the overlap (a large backfill) are
// still found once it commits. Sessions of other roles show no start time without pg_read_all_stats; the writer and
// the rollup share one role.
//
// The window this opens is every transaction of any client session on the database, not only the writer's: a session
// left idle in a transaction, or a long job, holds the watermark at its start, and each pass then reads back from
// there (plus the overlap). That costs reads only, because recomputing a key twice changes nothing.
const OLDEST_OPEN: &str = "(SELECT min(xact_start) - interval '1 microsecond' FROM pg_stat_activity \
                            WHERE datname = current_database() AND pid <> pg_backend_pid() \
                              AND backend_type = 'client backend' AND xact_start IS NOT NULL)";

pub(super) async fn advance(pool: &PgPool, observed_through: DateTime<Utc>) -> Result<(), sqlx::Error> {
    sqlx::query(&format!(
        "INSERT INTO rollup_watermarks (source_table, observed_through) VALUES ($1, LEAST($2, now(), {OLDEST_OPEN})) \
         ON CONFLICT (source_table) DO UPDATE SET \
           observed_through = GREATEST(rollup_watermarks.observed_through, LEAST(EXCLUDED.observed_through, now())), \
           updated_at = now()"
    ))
    .bind(FACT_DELIVERY_HOURLY)
    .bind(observed_through)
    .execute(pool)
    .await?;
    Ok(())
}
