use std::time::Duration;

use sqlx::postgres::PgPoolOptions;

use super::ExportState;
use super::auth::SecretKey;

const POOL_SIZE: u32 = 8;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportConfig {
    pub database_url: Option<String>,
    pub secret_key: Option<String>,
}

impl ExportConfig {
    pub fn from_lookup<F>(lookup: F) -> Self
    where
        F: Fn(&str) -> Option<String>,
    {
        let present = |name: &str| lookup(name).filter(|value| !value.is_empty());
        Self {
            database_url: present("DATABASE_URL"),
            secret_key: present("EXPORT_SECRET_KEY"),
        }
    }

    pub fn from_env() -> Self {
        Self::from_lookup(|name| std::env::var(name).ok())
    }
}

// Without DATABASE_URL or EXPORT_SECRET_KEY the route is not mounted: the first is needed to read data and the second to
// open the signing secrets. The pool connects lazily, so a database that is down at boot fails export requests with
// INTERNAL_ERROR instead of taking /healthz and /metrics down. Only a malformed value is an error.
pub async fn start(config: &ExportConfig) -> Result<Option<ExportState>, String> {
    let Some(database_url) = &config.database_url else {
        tracing::warn!("DATABASE_URL is not set, cost export is not served");
        return Ok(None);
    };
    let Some(secret) = &config.secret_key else {
        tracing::warn!("EXPORT_SECRET_KEY is not set, cost export is not served");
        return Ok(None);
    };
    let key = SecretKey::from_base64(secret)?;
    let pool = PgPoolOptions::new()
        .max_connections(POOL_SIZE)
        .acquire_timeout(Duration::from_secs(5))
        .connect_lazy(database_url)
        .map_err(|err| format!("cost export has an invalid DATABASE_URL: {err}"))?;
    Ok(Some(ExportState::new(pool, key)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lookup(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> + use<> {
        let owned: Vec<(String, String)> = pairs.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
        move |name| owned.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone())
    }

    #[test]
    fn empty_values_count_as_unset() {
        let config = ExportConfig::from_lookup(lookup(&[("DATABASE_URL", ""), ("EXPORT_SECRET_KEY", "x")]));
        assert_eq!(config.database_url, None);
        assert_eq!(config.secret_key.as_deref(), Some("x"));
    }

    #[tokio::test]
    async fn missing_secret_key_leaves_the_route_unmounted() {
        let config = ExportConfig {
            database_url: Some("postgres://localhost/x".to_owned()),
            secret_key: None,
        };
        assert!(start(&config).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn malformed_secret_key_is_reported() {
        let config = ExportConfig {
            database_url: Some("postgres://localhost/x".to_owned()),
            secret_key: Some("short".to_owned()),
        };
        assert!(start(&config).await.is_err());
    }
}
