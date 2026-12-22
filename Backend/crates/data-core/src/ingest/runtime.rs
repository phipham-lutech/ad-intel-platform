use std::sync::Arc;
use std::time::Duration;

use sqlx::postgres::PgPoolOptions;
use tokio::sync::watch;

use super::account::PgAccountDirectory;
use super::bus::{BusError, StreamBus};
use super::config::IngestConfig;
use super::consumer::{Consumer, ConsumerSettings};
use super::fx::PgFxRates;
use super::normalizer::NormalizerRegistry;
use super::pipeline::{Pipeline, PipelineLimits};
use super::redis_bus::RedisStreamBus;
use super::sink::BatchSink;
use super::store::R2ObjectStore;
use crate::observability::Metrics;

#[derive(Debug)]
pub enum RuntimeError {
    Database(String),
    Stream(BusError),
}

impl std::fmt::Display for RuntimeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Database(detail) => write!(f, "cannot connect to Postgres: {detail}"),
            Self::Stream(err) => err.fmt(f),
        }
    }
}

impl std::error::Error for RuntimeError {}

// The consumer role of data-core: wires Redis, R2, Postgres, the normalizers and the writer into one consumer.
pub struct IngestRuntime {
    consumer: Consumer,
}

impl IngestRuntime {
    pub async fn connect(
        config: &IngestConfig,
        normalizers: NormalizerRegistry,
        sink: Arc<dyn BatchSink>,
    ) -> Result<Self, RuntimeError> {
        let pool = PgPoolOptions::new()
            .max_connections(config.concurrency.saturating_add(2) as u32)
            .acquire_timeout(Duration::from_secs(10))
            .connect(&config.database_url)
            .await
            .map_err(|err| RuntimeError::Database(err.to_string()))?;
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
            .map_err(RuntimeError::Stream)?,
        );
        let pipeline = Arc::new(Pipeline::new(
            Arc::new(R2ObjectStore::new(&config.r2)),
            Arc::new(PgAccountDirectory::new(pool.clone())),
            Arc::new(PgFxRates::new(pool)),
            normalizers,
            PipelineLimits {
                max_payload_bytes: config.max_payload_bytes,
            },
        ));
        let settings = ConsumerSettings {
            batch_size: config.batch_size,
            concurrency: config.concurrency,
            block: config.block,
            claim_min_idle: config.claim_min_idle,
            max_deliveries: config.max_deliveries,
            max_transient: config.max_transient,
            message_timeout: config.message_timeout,
        };
        let consumer = Consumer::new(bus, pipeline, sink, settings);
        consumer.ensure_group().await.map_err(RuntimeError::Stream)?;
        Ok(Self { consumer })
    }

    pub fn with_metrics(mut self, metrics: Arc<Metrics>) -> Self {
        self.consumer = self.consumer.with_metrics(metrics);
        self
    }

    pub async fn run(&self, shutdown: watch::Receiver<bool>) {
        self.consumer.run(shutdown).await;
    }
}
