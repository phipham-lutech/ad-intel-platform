use std::collections::HashMap;

use chrono::{DateTime, Utc};
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::error::ApiError;

// The newest thumbnail of each Creative over every Ad Platform whose URL still works at `now`. Meta signs its URLs for a
// few days; an expired one answers 403, so a Creative with nothing else has no thumbnail.
pub async fn live(pool: &PgPool, ids: &[Uuid], now: DateTime<Utc>) -> Result<HashMap<Uuid, String>, ApiError> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT DISTINCT ON (m.creative_id) m.creative_id, m.thumbnail_url FROM platform_media m \
         WHERE m.creative_id = ANY($1) AND m.thumbnail_url IS NOT NULL \
           AND COALESCE(media_url_expires_at(m.thumbnail_url) > $2, true) \
         ORDER BY m.creative_id, m.created_at DESC",
    )
    .bind(ids)
    .bind(now)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().collect())
}
