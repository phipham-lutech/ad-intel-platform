// The consumer role of data-core: the ingest consumer (ingest.raw -> normalizers -> writer), the rollup (events
// consumer and the periodic incremental pass) and the outbox relay that moves the writer's events to the stream.
// Each part reads its own config; one whose config is missing stays off and says so, one whose Postgres or Redis is
// not up yet is retried until it answers or the process stops.

use std::fmt;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use tokio::sync::watch;

use crate::ingest::config::IngestConfig;
use crate::ingest::events::{EVENTS_STREAM, RedisEventPublisher};
use crate::ingest::normalizer::NormalizerRegistry;
use crate::ingest::runtime::IngestRuntime;
use crate::ingest::structure_store::{PgStructureStore, StructureSink};
use crate::normalizers::{adjust, register_ad_platform_normalizers};
use crate::observability::Metrics;
use crate::rollup::{RollupRuntime, RollupRuntimeConfig};
use crate::writer::outbox::{self, OutboxRelay};
use crate::writer::{PgCountryWriter, PgMmpWriter, PgStructureWatermark, PgWriter};

mod sink;

pub use sink::KindRouter;

const MIN_RETRY: Duration = Duration::from_secs(1);
const MAX_RETRY: Duration = Duration::from_secs(30);

fn retry_delay(failures: u32) -> Duration {
    let factor = 2u32.saturating_pow(failures.saturating_sub(1).min(5));
    MIN_RETRY.saturating_mul(factor).min(MAX_RETRY)
}

async fn connect_with_retry<T, E, F, Fut>(part: &str, mut shutdown: watch::Receiver<bool>, mut connect: F) -> Option<T>
where
    E: fmt::Display,
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, E>>,
{
    let mut failures: u32 = 0;
    while !*shutdown.borrow() {
        match connect().await {
            Ok(connected) => return Some(connected),
            Err(error) => {
                failures = failures.saturating_add(1);
                let delay = retry_delay(failures);
                tracing::error!(%error, ?delay, attempt = failures, part, "consumer part could not start, retrying");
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

async fn pool(url: &str, max_connections: u32) -> Result<PgPool, String> {
    PgPoolOptions::new()
        .max_connections(max_connections)
        .acquire_timeout(Duration::from_secs(10))
        .connect(url)
        .await
        .map_err(|err| format!("cannot connect to Postgres: {err}"))
}

// Every source the pullers publish: delivery, by-country delivery and structure of each Ad Platform, the Adjust kinds.
fn ingest_normalizers() -> NormalizerRegistry {
    let mut normalizers = NormalizerRegistry::new();
    register_ad_platform_normalizers(&mut normalizers);
    adjust::register(&mut normalizers, adjust::AdjustSettings::default());
    normalizers
}

async fn connect_ingest(config: &IngestConfig, metrics: Arc<Metrics>) -> Result<IngestRuntime, String> {
    // One writer connection per message handled at the same time, and a few spare for the structure sink.
    let pool = pool(&config.database_url, config.concurrency.saturating_add(4) as u32).await?;
    let events = RedisEventPublisher::connect(&config.redis_url, EVENTS_STREAM)
        .await
        .map_err(|err| err.to_string())?;
    let structure = StructureSink::new(
        Arc::new(PgStructureStore::new(pool.clone(), Arc::new(events))),
        Arc::new(PgStructureWatermark::new(pool.clone())),
    );
    let sink = KindRouter::new(
        Arc::new(PgWriter::new(pool.clone())),
        Arc::new(PgCountryWriter::new(pool.clone())),
        Arc::new(structure),
        Arc::new(PgMmpWriter::new(pool)),
    );
    let runtime = IngestRuntime::connect(config, ingest_normalizers(), Arc::new(sink))
        .await
        .map_err(|err| err.to_string())?;
    Ok(runtime.with_metrics(metrics))
}

async fn run_ingest(metrics: Arc<Metrics>, shutdown: watch::Receiver<bool>) {
    let config = match IngestConfig::from_env() {
        Ok(config) => config,
        Err(error) => {
            tracing::warn!(%error, "ingest consumer is off");
            return;
        }
    };
    let connect = || connect_ingest(&config, metrics.clone());
    let Some(runtime) = connect_with_retry("ingest", shutdown.clone(), connect).await else {
        return;
    };
    tracing::info!(stream = %config.stream, group = %config.group, "ingest consumer started");
    runtime.run(shutdown).await;
}

async fn run_rollup(shutdown: watch::Receiver<bool>) {
    let config = match RollupRuntimeConfig::from_env() {
        Ok(config) => config,
        Err(error) => {
            tracing::warn!(%error, "rollup is off");
            return;
        }
    };
    let Some(runtime) = connect_with_retry("rollup", shutdown.clone(), || RollupRuntime::connect(&config)).await else {
        return;
    };
    tracing::info!(stream = %config.stream, group = %config.group, "rollup started");
    runtime.run(shutdown).await;
}

async fn connect_relay(database_url: &str, redis_url: &str) -> Result<OutboxRelay, String> {
    let pool = pool(database_url, 4).await?;
    let publisher = outbox::RedisEventPublisher::connect(redis_url, outbox::EVENTS_STREAM)
        .await
        .map_err(|err| err.to_string())?;
    Ok(OutboxRelay::new(pool, Arc::new(publisher)))
}

async fn run_outbox_relay(shutdown: watch::Receiver<bool>) {
    let env = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    let (Some(database_url), Some(redis_url)) = (env("DATABASE_URL"), env("REDIS_URL")) else {
        tracing::warn!("outbox relay is off: DATABASE_URL and REDIS_URL are both required");
        return;
    };
    let connect = || connect_relay(&database_url, &redis_url);
    let Some(relay) = connect_with_retry("outbox relay", shutdown.clone(), connect).await else {
        return;
    };
    tracing::info!("outbox relay started");
    relay.run(shutdown).await;
}

// Runs every part of the consumer role until `shutdown` turns true.
pub async fn run(metrics: Arc<Metrics>, shutdown: watch::Receiver<bool>) {
    tokio::join!(
        run_ingest(metrics, shutdown.clone()),
        run_rollup(shutdown.clone()),
        run_outbox_relay(shutdown),
    );
    tracing::info!("consumer role stopped");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_wait_longer_after_each_failure_up_to_a_cap() {
        assert_eq!(retry_delay(1), Duration::from_secs(1));
        assert_eq!(retry_delay(2), Duration::from_secs(2));
        assert_eq!(retry_delay(4), Duration::from_secs(8));
        assert_eq!(retry_delay(50), MAX_RETRY);
    }

    #[test]
    fn the_ingest_consumer_reads_every_kind_the_pullers_publish() {
        use contracts::ingest_raw_v1::IngestRawKind;

        let registry = ingest_normalizers();
        for source in ["meta", "google", "tiktok"] {
            for kind in [IngestRawKind::Delivery, IngestRawKind::Structure] {
                assert!(registry.get(source, kind).is_some(), "{source} {kind}");
            }
        }
        for kind in [
            IngestRawKind::Cohort,
            IngestRawKind::CohortCountry,
            IngestRawKind::ActiveAdRevenue,
            IngestRawKind::Skan,
        ] {
            assert!(registry.get("adjust", kind).is_some(), "adjust {kind}");
        }
        for platform in ["meta", "google", "tiktok"] {
            assert!(
                registry.get(platform, IngestRawKind::DeliveryCountry).is_some(),
                "{platform}"
            );
        }
    }

    #[tokio::test]
    async fn a_stopped_process_gives_up_connecting() {
        let (stop, stopped) = watch::channel(false);
        stop.send(true).unwrap();
        let connected = connect_with_retry("test", stopped, || async { Err::<(), _>("down".to_owned()) }).await;
        assert!(connected.is_none());
    }
}
