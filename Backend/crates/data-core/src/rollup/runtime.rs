// The rollup half of the consumer role: the events consumer plus the periodic incremental pass, wired to Postgres and
// Redis.

use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use tokio::sync::watch;

use super::cache::{CacheError, RedisCostExportCache};
use super::consumer::EventConsumer;
use super::{Rollup, RollupConfig};
use crate::ingest::bus::{BusError, StreamBus};
use crate::ingest::config::IngestConfigError;
use crate::ingest::consumer::ConsumerSettings;
use crate::ingest::events::EVENTS_STREAM;
use crate::ingest::redis_bus::RedisStreamBus;

pub const DEFAULT_GROUP: &str = "data-core-rollup";
pub const DEFAULT_DEAD_LETTER_STREAM: &str = "events.dead";

#[derive(Clone, PartialEq, Eq)]
pub struct RollupRuntimeConfig {
    pub database_url: String,
    pub redis_url: String,
    pub stream: String,
    pub group: String,
    pub dead_letter_stream: String,
    pub consumer_name: String,
    // Events read at once. The mapping.changed and spend.revised events among them share one transaction per kind.
    pub batch_size: usize,
    pub block: Duration,
    pub claim_min_idle: Duration,
    pub max_deliveries: u32,
    // How often the incremental pass looks for fact rows written since the last one.
    pub refresh_interval: Duration,
    pub overlap: Duration,
    pub chunk_dates: usize,
}

impl fmt::Debug for RollupRuntimeConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RollupRuntimeConfig")
            .field("database_url", &"<redacted>")
            .field("redis_url", &"<redacted>")
            .field("stream", &self.stream)
            .field("group", &self.group)
            .field("dead_letter_stream", &self.dead_letter_stream)
            .field("consumer_name", &self.consumer_name)
            .field("refresh_interval", &self.refresh_interval)
            .finish_non_exhaustive()
    }
}

impl RollupRuntimeConfig {
    pub fn from_lookup<F>(lookup: F) -> Result<Self, IngestConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let required = |name: &'static str| {
            lookup(name)
                .filter(|value| !value.is_empty())
                .ok_or(IngestConfigError::Missing(name))
        };
        let text = |name: &'static str, default: &str| {
            lookup(name)
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| default.to_owned())
        };
        let number = |name: &'static str, default: u64, min: u64| -> Result<u64, IngestConfigError> {
            match lookup(name).filter(|value| !value.is_empty()) {
                None => Ok(default),
                Some(value) => match value.parse::<u64>() {
                    Ok(parsed) if parsed >= min => Ok(parsed),
                    _ => Err(IngestConfigError::Invalid { name, value }),
                },
            }
        };
        Ok(Self {
            database_url: required("DATABASE_URL")?,
            redis_url: required("REDIS_URL")?,
            stream: text("ROLLUP_EVENTS_STREAM", EVENTS_STREAM),
            group: text("ROLLUP_GROUP", DEFAULT_GROUP),
            dead_letter_stream: text("ROLLUP_DEAD_LETTER_STREAM", DEFAULT_DEAD_LETTER_STREAM),
            consumer_name: text(
                "ROLLUP_CONSUMER_NAME",
                &format!("data-core-rollup-{}", std::process::id()),
            ),
            batch_size: number("ROLLUP_BATCH_SIZE", 200, 1)? as usize,
            block: Duration::from_millis(number("ROLLUP_BLOCK_MS", 2_000, 1)?),
            claim_min_idle: Duration::from_millis(number("ROLLUP_CLAIM_IDLE_MS", 30_000, 1)?),
            max_deliveries: number("ROLLUP_MAX_DELIVERIES", 10, 1)?.min(u64::from(u32::MAX)) as u32,
            refresh_interval: Duration::from_secs(number("ROLLUP_REFRESH_SECONDS", 60, 1)?),
            overlap: Duration::from_secs(number("ROLLUP_OVERLAP_SECONDS", 600, 0)?),
            chunk_dates: number("ROLLUP_CHUNK_DATES", 3, 1)? as usize,
        })
    }

    pub fn from_env() -> Result<Self, IngestConfigError> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }
}

#[derive(Debug)]
pub enum RollupRuntimeError {
    Database(String),
    Stream(BusError),
    Cache(CacheError),
}

impl fmt::Display for RollupRuntimeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(detail) => write!(f, "cannot connect to Postgres: {detail}"),
            Self::Stream(err) => err.fmt(f),
            Self::Cache(err) => err.fmt(f),
        }
    }
}

impl std::error::Error for RollupRuntimeError {}

pub struct RollupRuntime {
    consumer: EventConsumer,
    rollup: Arc<Rollup>,
    refresh_interval: Duration,
}

impl RollupRuntime {
    pub async fn connect(config: &RollupRuntimeConfig) -> Result<Self, RollupRuntimeError> {
        let pool = PgPoolOptions::new()
            .max_connections(4)
            .acquire_timeout(Duration::from_secs(10))
            .connect(&config.database_url)
            .await
            .map_err(|err| RollupRuntimeError::Database(err.to_string()))?;
        let cache = RedisCostExportCache::connect(&config.redis_url)
            .await
            .map_err(RollupRuntimeError::Cache)?;
        let overlap = chrono::Duration::from_std(config.overlap).unwrap_or(RollupConfig::default().overlap);
        let rollup = Arc::new(Rollup::new(pool, Arc::new(cache)).with_config(RollupConfig {
            overlap,
            chunk_dates: config.chunk_dates,
        }));
        let bus: Arc<dyn StreamBus> = Arc::new(
            RedisStreamBus::connect(
                &config.redis_url,
                &config.stream,
                &config.group,
                &config.consumer_name,
                &config.dead_letter_stream,
                config.block,
            )
            .await
            .map_err(RollupRuntimeError::Stream)?,
        );
        let consumer = EventConsumer::new(
            bus,
            rollup.clone(),
            ConsumerSettings {
                batch_size: config.batch_size,
                block: config.block,
                claim_min_idle: config.claim_min_idle,
                max_deliveries: config.max_deliveries,
                ..ConsumerSettings::default()
            },
        );
        consumer.ensure_group().await.map_err(RollupRuntimeError::Stream)?;
        Ok(Self {
            consumer,
            rollup,
            refresh_interval: config.refresh_interval,
        })
    }

    pub fn rollup(&self) -> &Arc<Rollup> {
        &self.rollup
    }

    // Runs the events consumer and the periodic incremental pass until `shutdown` turns true.
    pub async fn run(&self, shutdown: watch::Receiver<bool>) {
        tokio::join!(self.consumer.run(shutdown.clone()), self.refresh_loop(shutdown));
    }

    async fn refresh_loop(&self, mut shutdown: watch::Receiver<bool>) {
        while !*shutdown.borrow() {
            match self.rollup.refresh_changed_keeping_newest(self.refresh_interval).await {
                Ok(report) if report.rows_changed() > 0 => tracing::info!(
                    app_hourly = report.app_hourly.total(),
                    campaign_daily = report.campaign_daily.total(),
                    creative_daily = report.creative_daily.total(),
                    "rollup pass applied"
                ),
                Ok(_) => {}
                Err(err) => tracing::error!(%err, "rollup pass failed"),
            }
            tokio::select! {
                () = tokio::time::sleep(self.refresh_interval) => {}
                changed = shutdown.changed() => {
                    if changed.is_err() {
                        break;
                    }
                }
            }
        }
        tracing::info!("rollup refresh loop stopped");
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn lookup(extra: &[(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        let mut values: HashMap<&'static str, &'static str> =
            HashMap::from([("DATABASE_URL", "postgres://x"), ("REDIS_URL", "redis://x")]);
        values.extend(extra.iter().copied());
        move |name| values.get(name).map(|value| (*value).to_owned())
    }

    #[test]
    fn defaults_read_the_events_stream_in_a_group_of_their_own() {
        let config = RollupRuntimeConfig::from_lookup(lookup(&[])).unwrap();
        assert_eq!(
            (config.stream.as_str(), config.group.as_str()),
            ("events", "data-core-rollup")
        );
        assert_eq!(config.dead_letter_stream, "events.dead");
        assert_eq!(
            (config.refresh_interval, config.batch_size),
            (Duration::from_secs(60), 200)
        );
        assert_eq!((config.overlap, config.chunk_dates), (Duration::from_secs(600), 3));
    }

    #[test]
    fn the_database_and_redis_urls_are_required() {
        let none = |_: &str| None;
        assert_eq!(
            RollupRuntimeConfig::from_lookup(none).unwrap_err(),
            IngestConfigError::Missing("DATABASE_URL")
        );
    }

    #[test]
    fn numbers_are_checked_and_urls_stay_out_of_debug_output() {
        let err = RollupRuntimeConfig::from_lookup(lookup(&[("ROLLUP_CHUNK_DATES", "0")])).unwrap_err();
        assert!(matches!(
            err,
            IngestConfigError::Invalid {
                name: "ROLLUP_CHUNK_DATES",
                ..
            }
        ));
        let config = RollupRuntimeConfig::from_lookup(lookup(&[("ROLLUP_OVERLAP_SECONDS", "0")])).unwrap();
        assert_eq!(config.overlap, Duration::ZERO);
        assert!(!format!("{config:?}").contains("postgres://"));
    }
}
