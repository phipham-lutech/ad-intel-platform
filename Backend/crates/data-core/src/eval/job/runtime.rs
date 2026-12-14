use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use tokio::sync::watch;

use super::listener::{EvaluationListener, EvaluationRunner, PgEvaluationRunner};
use super::run::RunSettings;
use super::window::{DEFAULT_LOOKBACK_DAYS, DEFAULT_WINDOW_DAYS};
use crate::ingest::bus::{BusError, StreamBus};
use crate::ingest::consumer::ConsumerSettings;
use crate::ingest::events::EVENTS_STREAM;
use crate::ingest::redis_bus::RedisStreamBus;

pub const DEFAULT_GROUP: &str = "data-core-evaluation";
pub const DEFAULT_DEAD_LETTER_STREAM: &str = "events.dead";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EvalConfigError {
    Missing(&'static str),
    Invalid { name: &'static str, value: String },
}

impl fmt::Display for EvalConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing(name) => write!(f, "environment variable {name} is required for the evaluation job"),
            Self::Invalid { name, value } => write!(f, "environment variable {name} has an invalid value '{value}'"),
        }
    }
}

impl std::error::Error for EvalConfigError {}

#[derive(Clone, PartialEq, Eq)]
pub struct EvalJobConfig {
    pub database_url: String,
    pub redis_url: String,
    pub stream: String,
    pub group: String,
    pub dead_letter_stream: String,
    pub consumer_name: String,
    pub consumer: ConsumerSettings,
    pub window_days: u32,
    // cohort_max_window_days: how far back "has Spend" and the cumulative Gate inputs look.
    pub lookback_days: u32,
}

impl fmt::Debug for EvalJobConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EvalJobConfig")
            .field("database_url", &"<redacted>")
            .field("redis_url", &"<redacted>")
            .field("stream", &self.stream)
            .field("group", &self.group)
            .field("dead_letter_stream", &self.dead_letter_stream)
            .field("consumer_name", &self.consumer_name)
            .field("consumer", &self.consumer)
            .field("window_days", &self.window_days)
            .field("lookback_days", &self.lookback_days)
            .finish()
    }
}

impl EvalJobConfig {
    pub fn from_lookup<F>(lookup: F) -> Result<Self, EvalConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let required = |name: &'static str| {
            lookup(name)
                .filter(|value| !value.is_empty())
                .ok_or(EvalConfigError::Missing(name))
        };
        let text = |name: &'static str, default: &str| {
            lookup(name)
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| default.to_owned())
        };
        let number = |name: &'static str, default: u32| -> Result<u32, EvalConfigError> {
            match lookup(name).filter(|value| !value.is_empty()) {
                None => Ok(default),
                Some(value) => match value.parse::<u32>() {
                    Ok(parsed) if parsed >= 1 => Ok(parsed),
                    _ => Err(EvalConfigError::Invalid { name, value }),
                },
            }
        };
        let defaults = ConsumerSettings::default();
        Ok(Self {
            database_url: required("DATABASE_URL")?,
            redis_url: required("REDIS_URL")?,
            stream: text("EVAL_EVENTS_STREAM", EVENTS_STREAM),
            group: text("EVAL_EVENTS_GROUP", DEFAULT_GROUP),
            dead_letter_stream: text("EVAL_DEAD_LETTER_STREAM", DEFAULT_DEAD_LETTER_STREAM),
            consumer_name: text("EVAL_CONSUMER_NAME", &format!("data-core-eval-{}", std::process::id())),
            consumer: ConsumerSettings {
                batch_size: defaults.batch_size,
                block: defaults.block,
                // A run reads and writes a whole App, so an event may be legitimately in flight for minutes.
                claim_min_idle: Duration::from_secs(u64::from(number("EVAL_CLAIM_IDLE_SECONDS", 300)?)),
                max_deliveries: number("EVAL_MAX_DELIVERIES", 5)?,
            },
            window_days: number("EVAL_WINDOW_DAYS", DEFAULT_WINDOW_DAYS)?,
            lookback_days: number("COHORT_MAX_WINDOW_DAYS", DEFAULT_LOOKBACK_DAYS)?,
        })
    }

    pub fn from_env() -> Result<Self, EvalConfigError> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }
}

#[derive(Debug)]
pub enum EvalRuntimeError {
    Database(String),
    Stream(BusError),
}

impl fmt::Display for EvalRuntimeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(detail) => write!(f, "cannot connect to Postgres: {detail}"),
            Self::Stream(err) => err.fmt(f),
        }
    }
}

impl std::error::Error for EvalRuntimeError {}

// The evaluation listener wired to Postgres and the Redis `events` stream.
pub struct EvaluationRuntime {
    listener: EvaluationListener,
}

impl EvaluationRuntime {
    pub async fn connect(config: &EvalJobConfig) -> Result<Self, EvalRuntimeError> {
        let pool = PgPoolOptions::new()
            .max_connections(4)
            .acquire_timeout(Duration::from_secs(10))
            .connect(&config.database_url)
            .await
            .map_err(|err| EvalRuntimeError::Database(err.to_string()))?;
        let bus: Arc<dyn StreamBus> = Arc::new(
            RedisStreamBus::connect(
                &config.redis_url,
                &config.stream,
                &config.group,
                &config.consumer_name,
                &config.dead_letter_stream,
                config.consumer.block,
            )
            .await
            .map_err(EvalRuntimeError::Stream)?,
        );
        let settings = RunSettings {
            window_days: config.window_days,
            lookback_days: config.lookback_days,
            ..RunSettings::default()
        };
        let runner: Arc<dyn EvaluationRunner> = Arc::new(PgEvaluationRunner::new(pool, settings));
        let listener = EvaluationListener::new(bus, runner, config.consumer);
        listener.ensure_group().await.map_err(EvalRuntimeError::Stream)?;
        Ok(Self { listener })
    }

    pub async fn run(&self, shutdown: watch::Receiver<bool>) {
        self.listener.run(shutdown).await;
    }
}

// Starts the evaluation listener for the consumer role. Without DATABASE_URL and REDIS_URL the job is left off and says
// so: a deployment that has not configured them is not an error of the other roles. Returns when `shutdown` turns true.
pub async fn run_evaluation_job(shutdown: watch::Receiver<bool>) {
    let config = match EvalJobConfig::from_env() {
        Ok(config) => config,
        Err(error) => {
            tracing::warn!(%error, "daily evaluation job is off");
            return;
        }
    };
    match EvaluationRuntime::connect(&config).await {
        Ok(runtime) => {
            tracing::info!(group = %config.group, stream = %config.stream, "daily evaluation job started");
            runtime.run(shutdown).await;
        }
        Err(error) => tracing::error!(%error, "daily evaluation job could not start"),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn base() -> HashMap<&'static str, &'static str> {
        HashMap::from([
            ("DATABASE_URL", "postgres://u:p@localhost/db"),
            ("REDIS_URL", "redis://localhost:6379"),
        ])
    }

    fn load(values: &HashMap<&'static str, &'static str>) -> Result<EvalJobConfig, EvalConfigError> {
        EvalJobConfig::from_lookup(|name| values.get(name).map(|value| (*value).to_owned()))
    }

    #[test]
    fn defaults_listen_on_the_events_stream_with_a_group_of_their_own() {
        let config = load(&base()).unwrap();

        assert_eq!(config.stream, "events");
        assert_eq!(config.group, "data-core-evaluation");
        assert_eq!(config.dead_letter_stream, "events.dead");
        assert_eq!((config.window_days, config.lookback_days), (14, 60));
        assert_eq!(config.consumer.max_deliveries, 5);
    }

    #[test]
    fn the_connection_strings_are_required_and_never_printed() {
        for name in ["DATABASE_URL", "REDIS_URL"] {
            let mut values = base();
            values.remove(name);
            assert_eq!(load(&values), Err(EvalConfigError::Missing(name)));
        }
        let shown = format!("{:?}", load(&base()).unwrap());
        assert!(!shown.contains("postgres://"));
        assert!(!shown.contains("redis://"));
    }

    #[test]
    fn overrides_are_parsed_and_bad_numbers_are_rejected() {
        let mut values = base();
        values.insert("EVAL_WINDOW_DAYS", "21");
        values.insert("COHORT_MAX_WINDOW_DAYS", "90");
        let config = load(&values).unwrap();
        assert_eq!((config.window_days, config.lookback_days), (21, 90));
        values.insert("EVAL_WINDOW_DAYS", "0");
        assert!(matches!(
            load(&values),
            Err(EvalConfigError::Invalid {
                name: "EVAL_WINDOW_DAYS",
                ..
            })
        ));
    }
}
