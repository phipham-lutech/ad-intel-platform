use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use tokio::sync::watch;

use super::listener::{EvaluationListener, EvaluationRunner, PgEvaluationRunner, backoff};
use super::run::RunSettings;
use super::window::{DEFAULT_LOOKBACK_DAYS, DEFAULT_WINDOW_DAYS};
use crate::ingest::bus::{BusError, StreamBus};
use crate::ingest::consumer::ConsumerSettings;
use crate::ingest::events::{EVENTS_STREAM, EventPublisher, RedisEventPublisher};
use crate::ingest::redis_bus::RedisStreamBus;
use crate::writer::config::revision_window_days_from;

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
    // The Spend revision window Revision Stability reads, shared with the writer through SPEND_REVISION_WINDOW_DAYS.
    pub revision_window_days: u32,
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
                ..ConsumerSettings::default()
            },
            window_days: number("EVAL_WINDOW_DAYS", DEFAULT_WINDOW_DAYS)?,
            lookback_days: number("COHORT_MAX_WINDOW_DAYS", DEFAULT_LOOKBACK_DAYS)?,
            revision_window_days: revision_window_days_from(&lookup),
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
            revision_window_days: config.revision_window_days,
            ..RunSettings::default()
        };
        let runner: Arc<dyn EvaluationRunner> = Arc::new(PgEvaluationRunner::new(pool, settings));
        let events: Arc<dyn EventPublisher> = Arc::new(
            RedisEventPublisher::connect(&config.redis_url, &config.stream)
                .await
                .map_err(EvalRuntimeError::Stream)?,
        );
        let listener = EvaluationListener::new(bus, runner, events, config.consumer);
        listener.ensure_group().await.map_err(EvalRuntimeError::Stream)?;
        Ok(Self { listener })
    }

    pub async fn run(&self, shutdown: watch::Receiver<bool>) {
        self.listener.run(shutdown).await;
    }
}

// Calls `connect` until it succeeds, waiting a growing delay between failures, so a Postgres or Redis that is not up
// yet at boot (compose start order, a network blip) only delays the job. Returns None when `shutdown` turns true first.
async fn connect_with_retry<T, E, F, Fut>(mut shutdown: watch::Receiver<bool>, mut connect: F) -> Option<T>
where
    E: fmt::Display,
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, E>>,
{
    let mut failures: u32 = 0;
    while !*shutdown.borrow() {
        match connect().await {
            Ok(connected) => return Some(connected),
            Err(error) => {
                failures = failures.saturating_add(1);
                let delay = backoff(failures);
                tracing::error!(%error, ?delay, attempt = failures, "daily evaluation job could not start, retrying");
                tokio::select! {
                    () = tokio::time::sleep(delay) => {}
                    changed = shutdown.changed() => {
                        if changed.is_err() {
                            return None;
                        }
                    }
                }
            }
        }
    }
    None
}

// Starts the evaluation listener for the consumer role. Without DATABASE_URL and REDIS_URL the job is left off and says
// so: a deployment that has not configured them is not an error of the other roles. An unreachable Postgres or Redis is
// retried until it answers. Returns when `shutdown` turns true.
pub async fn run_evaluation_job(shutdown: watch::Receiver<bool>) {
    let config = match EvalJobConfig::from_env() {
        Ok(config) => config,
        Err(error) => {
            tracing::warn!(%error, "daily evaluation job is off");
            return;
        }
    };
    let Some(runtime) = connect_with_retry(shutdown.clone(), || EvaluationRuntime::connect(&config)).await else {
        tracing::info!("daily evaluation job stopped before it could start");
        return;
    };
    tracing::info!(group = %config.group, stream = %config.stream, "daily evaluation job started");
    runtime.run(shutdown).await;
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

    #[tokio::test]
    async fn a_failed_connect_is_retried_until_it_succeeds() {
        let (_stop, stopped) = watch::channel(false);
        let attempts = std::sync::atomic::AtomicU32::new(0);

        let connected = connect_with_retry(stopped, || async {
            let attempt = attempts.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
            if attempt < 4 { Err(attempt) } else { Ok(attempt) }
        })
        .await;

        assert_eq!(connected, Some(4));
    }

    #[tokio::test]
    async fn shutdown_ends_the_connect_retries() {
        let (stop, stopped) = watch::channel(false);
        let attempts = std::sync::atomic::AtomicU32::new(0);
        let retrying = connect_with_retry(stopped, || async {
            if attempts.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 2 {
                let _ = stop.send(true);
            }
            Err::<(), _>("down")
        });

        assert_eq!(retrying.await, None);
        assert_eq!(attempts.load(std::sync::atomic::Ordering::SeqCst), 3);
    }

    #[test]
    fn defaults_listen_on_the_events_stream_with_a_group_of_their_own() {
        let config = load(&base()).unwrap();

        assert_eq!(config.stream, "events");
        assert_eq!(config.group, "data-core-evaluation");
        assert_eq!(config.dead_letter_stream, "events.dead");
        assert_eq!((config.window_days, config.lookback_days), (14, 60));
        assert_eq!(config.revision_window_days, 30);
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
        values.insert("SPEND_REVISION_WINDOW_DAYS", "45");
        assert_eq!(load(&values).unwrap().revision_window_days, 45);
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
