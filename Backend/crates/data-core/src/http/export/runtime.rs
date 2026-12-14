use std::sync::Arc;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;

use super::ExportState;
use super::cache::{DEFAULT_KEY_PREFIX, ExportCache, NoCache, RedisCache};

const POOL_SIZE: u32 = 8;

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

// Without DATABASE_URL there is nothing to export from and the route is not mounted. The pool connects lazily, so a
// database that is down at boot fails export requests with INTERNAL_ERROR instead of taking /healthz and /metrics
// down. Without Redis, or with Redis unreachable at boot, the export is served uncached. Only a malformed
// DATABASE_URL is an error.
pub async fn start(config: &ExportConfig) -> Result<Option<ExportState>, String> {
    let Some(database_url) = &config.database_url else {
        tracing::warn!("DATABASE_URL is not set, cost export is not served");
        return Ok(None);
    };
    let pool = PgPoolOptions::new()
        .max_connections(POOL_SIZE)
        .acquire_timeout(Duration::from_secs(5))
        .connect_lazy(database_url)
        .map_err(|err| format!("cost export has an invalid DATABASE_URL: {err}"))?;
    let cache = match &config.redis_url {
        None => {
            tracing::warn!("REDIS_URL is not set, cost export is served uncached");
            Arc::new(NoCache) as Arc<dyn ExportCache>
        }
        Some(url) => connect_cache(url).await,
    };
    Ok(Some(ExportState::new(pool, cache)))
}

async fn connect_cache(url: &str) -> Arc<dyn ExportCache> {
    let connected = match redis::Client::open(url) {
        Ok(client) => client.get_connection_manager().await,
        Err(error) => Err(error),
    };
    match connected {
        Ok(connection) => Arc::new(RedisCache::new(connection, DEFAULT_KEY_PREFIX)),
        Err(error) => {
            tracing::warn!(%error, "cost export cannot reach Redis, serving uncached");
            Arc::new(NoCache)
        }
    }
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

    #[tokio::test]
    async fn unreachable_backends_at_boot_still_mount_the_route() {
        let config = ExportConfig {
            database_url: Some("postgres://nobody@127.0.0.1:1/none".to_owned()),
            redis_url: Some("redis://127.0.0.1:1".to_owned()),
        };
        let state = start(&config).await.unwrap();
        assert!(state.is_some());
    }

    #[tokio::test]
    async fn a_malformed_database_url_is_reported() {
        let config = ExportConfig {
            database_url: Some("not a url".to_owned()),
            redis_url: None,
        };
        assert!(start(&config).await.is_err());
    }
}
