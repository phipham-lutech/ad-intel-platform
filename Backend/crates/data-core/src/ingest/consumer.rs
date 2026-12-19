use std::sync::Arc;
use std::time::Duration;

use tokio::sync::watch;

use super::bus::{BusError, DeadLetter, StreamBus, StreamEntry};
use super::error::{ProcessError, Rejection, reason};
use super::pipeline::Pipeline;
use super::sink::{BatchSink, SinkError};
use crate::observability::Metrics;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConsumerSettings {
    pub batch_size: usize,
    pub block: Duration,
    pub claim_min_idle: Duration,
    pub max_deliveries: u32,
    // Transient failures (platform, storage or writer outages) allowed per message before it is dead-lettered. Much
    // larger than max_deliveries, because an outage that clears on its own must not cost the data.
    pub max_transient: u32,
}

impl Default for ConsumerSettings {
    fn default() -> Self {
        Self {
            batch_size: 10,
            block: Duration::from_secs(2),
            claim_min_idle: Duration::from_secs(30),
            max_deliveries: 10,
            max_transient: 200,
        }
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct TickStats {
    pub claimed: usize,
    pub read: usize,
    pub acked: usize,
    pub dead_lettered: usize,
    pub left_pending: usize,
}

const MAX_BACKOFF: Duration = Duration::from_secs(10);
const MIN_BACKOFF: Duration = Duration::from_millis(100);

pub struct Consumer {
    bus: Arc<dyn StreamBus>,
    pipeline: Arc<Pipeline>,
    sink: Arc<dyn BatchSink>,
    settings: ConsumerSettings,
    metrics: Option<Arc<Metrics>>,
}

impl Consumer {
    pub fn new(
        bus: Arc<dyn StreamBus>,
        pipeline: Arc<Pipeline>,
        sink: Arc<dyn BatchSink>,
        settings: ConsumerSettings,
    ) -> Self {
        Self {
            bus,
            pipeline,
            sink,
            settings,
            metrics: None,
        }
    }

    pub fn with_metrics(mut self, metrics: Arc<Metrics>) -> Self {
        self.metrics = Some(metrics);
        self
    }

    pub async fn ensure_group(&self) -> Result<(), BusError> {
        self.bus.ensure_group().await
    }

    // One pass: first the messages that were given to a consumer and never acknowledged (XAUTOCLAIM after the idle
    // time), then new ones (XREADGROUP). A message that cannot be processed never fails the pass: it is dead-lettered
    // or left pending. Only a stream error reaches the caller.
    pub async fn tick(&self) -> Result<TickStats, BusError> {
        let mut stats = TickStats::default();
        let claimed = self
            .bus
            .claim_idle(self.settings.claim_min_idle, self.settings.batch_size)
            .await?;
        stats.claimed = claimed.len();
        for entry in claimed {
            self.handle(entry, &mut stats).await;
        }
        let fresh = self.bus.read_new(self.settings.batch_size, self.settings.block).await?;
        stats.read = fresh.len();
        for entry in fresh {
            self.handle(entry, &mut stats).await;
        }
        if let Some(metrics) = &self.metrics {
            metrics.record_tick(&stats);
        }
        Ok(stats)
    }

    // Runs until `shutdown` turns true. A stream outage is retried with a growing delay and the group is created again
    // in case Redis lost it; the loop itself never ends because of an error.
    pub async fn run(&self, mut shutdown: watch::Receiver<bool>) {
        let mut failures: u32 = 0;
        while !*shutdown.borrow() {
            match self.tick().await {
                Ok(_) => {
                    failures = 0;
                    // XREADGROUP blocks and so yields on a real stream; this keeps the loop fair when a read
                    // returns at once (an empty stream with no block, a test double).
                    tokio::task::yield_now().await;
                }
                Err(err) => {
                    failures = failures.saturating_add(1);
                    let delay = backoff(failures);
                    tracing::error!(%err, ?delay, "ingest stream pass failed, retrying");
                    tokio::select! {
                        () = tokio::time::sleep(delay) => {}
                        changed = shutdown.changed() => {
                            if changed.is_err() {
                                break;
                            }
                        }
                    }
                    if let Err(err) = self.bus.ensure_group().await {
                        tracing::error!(%err, "could not ensure the consumer group");
                    }
                }
            }
        }
        tracing::info!("ingest consumer stopped");
    }

    async fn handle(&self, entry: StreamEntry, stats: &mut TickStats) {
        // A message that has only failed transiently is governed by the transient budget, not by delivery_count:
        // an outage that outlasts max_deliveries must not cost the data. Only a message that keeps failing for a
        // reason other than a transient one is ended by the delivery limit.
        if entry.delivery_count > self.settings.max_deliveries && !self.has_transient_history(&entry).await {
            let detail = format!(
                "delivered {} times without success, the limit is {}",
                entry.delivery_count, self.settings.max_deliveries
            );
            self.dead_letter(&entry, Rejection::new(reason::MAX_DELIVERIES_EXCEEDED, detail), stats)
                .await;
            return;
        }
        let Some(payload) = entry.payload() else {
            let rejection = Rejection::new(reason::MALFORMED_MESSAGE, "the stream entry has no payload field");
            self.dead_letter(&entry, rejection, stats).await;
            return;
        };
        match self.pipeline.process(payload).await {
            Ok(batch) => match self.sink.write(&batch).await {
                Ok(()) => self.ack(&entry, stats).await,
                Err(SinkError::Rejected(detail)) => {
                    self.dead_letter(&entry, Rejection::new(reason::SINK_REJECTED, detail), stats)
                        .await;
                }
                Err(SinkError::Transient(detail)) => self.transient(&entry, "writer", &detail, stats).await,
            },
            Err(ProcessError::Rejected(rejection)) => self.dead_letter(&entry, rejection, stats).await,
            Err(ProcessError::Transient(transient)) => {
                self.transient(&entry, transient.stage, &transient.detail, stats).await;
            }
        }
    }

    // True when this message has already failed transiently at least once. A lookup error counts as no history, so the
    // delivery limit still applies and the message cannot stay pending forever on a broken counter.
    async fn has_transient_history(&self, entry: &StreamEntry) -> bool {
        match self.bus.transient_failures(&entry.id).await {
            Ok(count) => count > 0,
            Err(err) => {
                tracing::error!(id = %entry.id, %err, "could not read the transient failure count");
                false
            }
        }
    }

    // A transient failure keeps the message pending and is counted on its own. Only when the outage has lasted past
    // max_transient attempts is the message dead-lettered, with the stage and the last error as the reason.
    async fn transient(&self, entry: &StreamEntry, stage: &str, detail: &str, stats: &mut TickStats) {
        let attempts = match self.bus.record_transient_failure(&entry.id).await {
            Ok(total) => total,
            Err(err) => {
                tracing::error!(id = %entry.id, %err, "could not count a transient failure, the message stays pending");
                self.leave_pending(entry, stage, detail, stats);
                return;
            }
        };
        if attempts > self.settings.max_transient {
            let rejection = Rejection::new(
                reason::TRANSIENT_RETRIES_EXCEEDED,
                format!("failed {attempts} times transiently, last at {stage}: {detail}"),
            );
            self.dead_letter(entry, rejection, stats).await;
            return;
        }
        self.leave_pending(entry, stage, detail, stats);
    }

    async fn ack(&self, entry: &StreamEntry, stats: &mut TickStats) {
        match self.bus.ack(&entry.id).await {
            Ok(()) => stats.acked += 1,
            Err(err) => {
                tracing::error!(id = %entry.id, %err, "could not acknowledge, the message will be delivered again");
                stats.left_pending += 1;
            }
        }
    }

    fn leave_pending(&self, entry: &StreamEntry, stage: &str, detail: &str, stats: &mut TickStats) {
        tracing::warn!(
            id = %entry.id,
            delivery = entry.delivery_count,
            stage,
            detail,
            "message left pending for a retry"
        );
        stats.left_pending += 1;
    }

    async fn dead_letter(&self, entry: &StreamEntry, rejection: Rejection, stats: &mut TickStats) {
        let issues_json = if rejection.issues.is_empty() {
            None
        } else {
            serde_json::to_string(&rejection.issues).ok()
        };
        let letter = DeadLetter {
            code: rejection.code,
            detail: rejection.detail.clone(),
            issues_json,
            issue_total: rejection.issue_total,
            delivery_count: entry.delivery_count,
        };
        match self.bus.dead_letter(entry, &letter).await {
            Ok(()) => {
                tracing::warn!(
                    id = %entry.id,
                    reason = letter.code,
                    detail = %letter.detail,
                    "message moved to the dead-letter stream"
                );
                stats.dead_lettered += 1;
            }
            Err(err) => {
                tracing::error!(id = %entry.id, %err, "could not dead-letter, the message will be delivered again");
                stats.left_pending += 1;
            }
        }
    }
}

fn backoff(failures: u32) -> Duration {
    let factor = 2u32.saturating_pow(failures.saturating_sub(1).min(8));
    MIN_BACKOFF.saturating_mul(factor).min(MAX_BACKOFF)
}
