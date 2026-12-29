use std::str::FromStr;
use std::time::Duration;

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

use super::ExportState;
use super::auth::{EnvConsumer, SecretKey};

const POOL_SIZE: u32 = 8;

#[derive(Clone, Default)]
pub struct ExportConfig {
    pub database_url: Option<String>,
    pub secret_key: Option<String>,
    pub api_key: Option<String>,
    pub signing_secret: Option<String>,
    pub allowed_ips: Option<String>,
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
            api_key: present("EXPORT_API_KEY"),
            signing_secret: present("EXPORT_SIGNING_SECRET"),
            allowed_ips: present("EXPORT_ALLOWED_IPS"),
        }
    }

    // The three values work only together, so a half-filled set is reported instead of refusing every call.
    fn env_consumer(&self) -> Result<Option<EnvConsumer>, String> {
        match (&self.api_key, &self.signing_secret, &self.allowed_ips) {
            (None, None, None) => Ok(None),
            (Some(key), Some(secret), Some(ips)) => EnvConsumer::new(key, secret, ips).map(Some),
            _ => Err("EXPORT_API_KEY, EXPORT_SIGNING_SECRET and EXPORT_ALLOWED_IPS must be set together".to_owned()),
        }
    }

    pub fn from_env() -> Self {
        Self::from_lookup(|name| std::env::var(name).ok())
    }
}

// The route needs DATABASE_URL and at least one way to know a caller: the consumer of the environment, or
// EXPORT_SECRET_KEY, which opens the signing secrets of the Cost Consumers in the database. The pool connects lazily, so a database that is down at boot fails export requests with
// INTERNAL_ERROR instead of taking /healthz and /metrics down. Only a malformed value is an error.
pub async fn start(config: &ExportConfig) -> Result<Option<ExportState>, String> {
    let Some(database_url) = &config.database_url else {
        tracing::warn!("DATABASE_URL is not set, cost export is not served");
        return Ok(None);
    };
    let env_consumer = config.env_consumer()?;
    let key = config.secret_key.as_deref().map(SecretKey::from_base64).transpose()?;
    if env_consumer.is_none() && key.is_none() {
        tracing::warn!("neither EXPORT_API_KEY nor EXPORT_SECRET_KEY is set, cost export is not served");
        return Ok(None);
    }
    // A connection keeps its prepared statements, and after five calls Postgres may settle on one plan for any App and
    // any range, which takes three times as long. Planning each call costs a few milliseconds.
    let options = PgConnectOptions::from_str(database_url)
        .map_err(|err| format!("cost export has an invalid DATABASE_URL: {err}"))?
        .options([("plan_cache_mode", "force_custom_plan")]);
    let pool = PgPoolOptions::new()
        .max_connections(POOL_SIZE)
        .acquire_timeout(Duration::from_secs(5))
        .connect_lazy_with(options);
    Ok(Some(ExportState::new(pool, key, env_consumer)))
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
            ..ExportConfig::default()
        };
        assert!(start(&config).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn the_env_consumer_mounts_the_route_and_needs_all_three_values() {
        let mut config = ExportConfig {
            database_url: Some("postgres://localhost/x".to_owned()),
            api_key: Some("k".repeat(35)),
            signing_secret: Some("s".repeat(48)),
            ..ExportConfig::default()
        };
        assert!(start(&config).await.err().unwrap().contains("must be set together"));
        config.allowed_ips = Some("203.0.113.10".to_owned());
        assert!(start(&config).await.unwrap().is_some());
    }

    #[tokio::test]
    async fn malformed_secret_key_is_reported() {
        let config = ExportConfig {
            database_url: Some("postgres://localhost/x".to_owned()),
            secret_key: Some("short".to_owned()),
            ..ExportConfig::default()
        };
        assert!(start(&config).await.is_err());
    }

    #[tokio::test]
    async fn every_call_gets_its_own_plan() {
        let config = ExportConfig {
            database_url: Some("postgres://localhost/x".to_owned()),
            secret_key: Some("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=".to_owned()),
            ..ExportConfig::default()
        };
        let state = start(&config).await.unwrap().unwrap();
        let options = state.pool.connect_options();
        assert_eq!(options.get_options(), Some("-c plan_cache_mode=force_custom_plan"));
    }
}
