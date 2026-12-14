use axum::http::HeaderMap;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::error::ExportError;

pub const API_KEY_HEADER: &str = "x-api-key";
const LAST_USED_THROTTLE: &str = "1 minute";

#[derive(Debug, Clone)]
pub struct ApiKeyScope {
    pub key_id: Uuid,
    pub all_apps: bool,
    pub app_ids: Vec<Uuid>,
}

impl ApiKeyScope {
    pub fn allows(&self, app_id: Uuid) -> bool {
        self.all_apps || self.app_ids.contains(&app_id)
    }
}

// The api service stores the lowercase hex SHA-256 of the whole key string, so one indexed lookup authenticates.
pub fn hash_api_key(plain: &str) -> String {
    Sha256::digest(plain.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub async fn authenticate(pool: &PgPool, headers: &HeaderMap) -> Result<ApiKeyScope, ExportError> {
    let plain = headers
        .get(API_KEY_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or(ExportError::Unauthenticated)?;
    let row: Option<(Uuid, bool, Vec<Uuid>)> = sqlx::query_as(
        "SELECT id, all_apps, app_ids FROM api_keys \
         WHERE key_hash = $1 AND status = 'active' AND (expires_at IS NULL OR expires_at > now())",
    )
    .bind(hash_api_key(plain))
    .fetch_optional(pool)
    .await?;
    let (key_id, all_apps, app_ids) = row.ok_or(ExportError::Unauthenticated)?;
    touch_last_used(pool.clone(), key_id);
    Ok(ApiKeyScope {
        key_id,
        all_apps,
        app_ids,
    })
}

// Off the request path and at most once a minute per key, so a busy Cost Consumer never waits on a write.
fn touch_last_used(pool: PgPool, key_id: Uuid) {
    tokio::spawn(async move {
        let sql = format!(
            "UPDATE api_keys SET last_used_at = now() \
             WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '{LAST_USED_THROTTLE}')"
        );
        if let Err(error) = sqlx::query(&sql).bind(key_id).execute(&pool).await {
            tracing::warn!(%error, "could not record api key use");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_is_sha256_hex_of_the_whole_key() {
        assert_eq!(
            hash_api_key("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
