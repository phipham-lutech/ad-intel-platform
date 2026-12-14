use std::sync::Arc;
use std::time::Duration;

use redis::aio::ConnectionManager;
use sqlx::postgres::PgPoolOptions;

use super::ExportState;
use super::cache::{DEFAULT_KEY_PREFIX, ExportCache, NoCache, RedisCache, run_invalidation_listener};
use crate::ingest::events::EVENTS_STREAM;

const POOL_SIZE: u32 = 8;
const LISTENER_BLOCK: Duration = Duration::from_secs(5);
const LISTENER_CONSUMER: &str = "export-cache-1";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportConfig {
    pub database_url: Option<String>,
    pub redis_url: Option<String>,
}

impl ExportConfig {
    pub fn from_lookup<F>(lookup: F) -> Self
    where
        F: Fn(&str) -> Option<String>,
    {
        let present = |name: &str| lookup(name).filter(|value| !value.is_empty());
        Self {
            database_url: present("DATABASE_URL"),
            redis_url: present("REDIS_URL"),
        }
    }

    pub fn from_env() -> Self {
        Self::from_lookup(|name| std::env::var(name).ok())
    }
}

// Without DATABASE_URL there is nothing to export from and the route is not mounted. Without Redis the export still
// works, uncached.
pub async fn start(config: &ExportConfig) -> Result<Option<ExportState>, String> {
    let Some(database_url) = &config.database_url else {
        tracing::warn!("DATABASE_URL is not set, cost export is not served");
        return Ok(None);
    };
    let pool = PgPoolOptions::new()
        .max_connections(POOL_SIZE)
        .acquire_timeout(Duration::from_secs(5))
        .connect(database_url)
        .await
        .map_err(|err| format!("cost export cannot reach Postgres: {err}"))?;
    let cache: Arc<dyn ExportCache> = match &config.redis_url {
        None => {
            tracing::warn!("REDIS_URL is not set, cost export is served uncached");
            Arc::new(NoCache)
        }
        Some(url) => {
            let client = redis::Client::open(url.as_str()).map_err(|err| err.to_string())?;
            let unreachable = |err: redis::RedisError| format!("cost export cannot reach Redis: {err}");
            let cache_connection = client.get_connection_manager().await.map_err(unreachable)?;
            // A blocking read holds its connection, so the listener never shares one with the cache.
            let listener_connection = client
                .get_connection_manager_with_config(
                    redis::aio::ConnectionManagerConfig::new()
                        .set_response_timeout(Some(LISTENER_BLOCK + Duration::from_secs(10)))
                        .set_connection_timeout(Some(Duration::from_secs(5))),
                )
                .await
                .map_err(unreachable)?;
            let cache: Arc<dyn ExportCache> = Arc::new(RedisCache::new(cache_connection, DEFAULT_KEY_PREFIX));
            spawn_listener(listener_connection, Arc::clone(&cache));
            cache
        }
    };
    Ok(Some(ExportState::new(pool, cache)))
}

fn spawn_listener(connection: ConnectionManager, cache: Arc<dyn ExportCache>) {
    tokio::spawn(async move {
        run_invalidation_listener(connection, cache, EVENTS_STREAM, LISTENER_CONSUMER, LISTENER_BLOCK).await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_values_count_as_unset() {
        let config = ExportConfig::from_lookup(|name| match name {
            "DATABASE_URL" => Some("postgres://x".to_owned()),
            "REDIS_URL" => Some(String::new()),
            _ => None,
        });
        assert_eq!(config.database_url.as_deref(), Some("postgres://x"));
        assert_eq!(config.redis_url, None);
    }
}
