use std::sync::Arc;
use std::time::Duration;

use tokio::sync::{Semaphore, watch};
use tokio::task::JoinSet;

use super::bus::{BusError, DeadLetter, StreamBus, StreamEntry};
use super::error::{ProcessError, Rejection, reason};
use super::pipeline::Pipeline;
use super::sink::{BatchSink, SinkError};
use crate::observability::Metrics;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ConsumerSettings {
    pub batch_size: usize,
    // Messages of different Ad Accounts handled at the same time; those of one account keep their stream order.
    pub concurrency: usize,
    pub block: Duration,
    pub claim_min_idle: Duration,
    pub max_deliveries: u32,
    // Transient failures (platform, storage or writer outages) allowed per message before it is dead-lettered. Much
    // larger than max_deliveries, because an outage that clears on its own must not cost the data.
    pub max_transient: u32,
    // The longest one message may take to download, normalize and write. A message past it is left pending and counts
    // as a delivery, so one that hangs cannot hold the pass, and every other Ad Account behind it, forever.
    pub message_timeout: Duration,
}

impl Default for ConsumerSettings {
    fn default() -> Self {
        Self {
            batch_size: 10,
            concurrency: 1,
            block: Duration::from_secs(2),
            claim_min_idle: Duration::from_secs(30),
            max_deliveries: 10,
            max_transient: 200,
            message_timeout: Duration::from_secs(60),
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
    core: Arc<Core>,
    metrics: Option<Arc<Metrics>>,
}

// What a message needs to be handled, shared by the tasks that handle messages side by side.
struct Core {
    bus: Arc<dyn StreamBus>,
    pipeline: Arc<Pipeline>,
    sink: Arc<dyn BatchSink>,
    settings: ConsumerSettings,
}

impl Consumer {
    pub fn new(
        bus: Arc<dyn StreamBus>,
        pipeline: Arc<Pipeline>,
        sink: Arc<dyn BatchSink>,
        settings: ConsumerSettings,
    ) -> Self {
        Self {
            core: Arc::new(Core {
                bus,
                pipeline,
                sink,
                settings,
            }),
            metrics: None,
        }
    }

    pub fn with_metrics(mut self, metrics: Arc<Metrics>) -> Self {
        self.metrics = Some(metrics);
        self
    }

    pub async fn ensure_group(&self) -> Result<(), BusError> {
        self.core.bus.ensure_group().await
    }

    // One pass: first the messages that were given to a consumer and never acknowledged (XAUTOCLAIM after the idle
    // time), then new ones (XREADGROUP). A message that cannot be processed never fails the pass: it is dead-lettered
    // or left pending. Only a stream error reaches the caller.
    //
    // The messages of one pass are grouped by Ad Account. Groups run side by side, up to `concurrency` at a time; the
    // messages of one group run in stream order, so a later payload of an account never overtakes an earlier one.
    pub async fn tick(&self) -> Result<TickStats, BusError> {
        let settings = self.core.settings;
        let mut stats = TickStats::default();
        let mut entries = self
            .core
            .bus
            .claim_idle(settings.claim_min_idle, settings.batch_size)
            .await?;
        stats.claimed = entries.len();
        let fresh = self.core.bus.read_new(settings.batch_size, settings.block).await?;
        stats.read = fresh.len();
        entries.extend(fresh);

        let limit = Arc::new(Semaphore::new(settings.concurrency.max(1)));
        let mut tasks = JoinSet::new();
        for group in group_by_account(entries) {
            let core = self.core.clone();
            let limit = limit.clone();
            tasks.spawn(async move {
                let _permit = limit.acquire_owned().await;
                let mut done = TickStats::default();
                for entry in group {
                    core.handle(entry, &mut done).await;
                }
                done
            });
        }
        while let Some(joined) = tasks.join_next().await {
            match joined {
                Ok(done) => {
                    stats.acked += done.acked;
                    stats.dead_lettered += done.dead_lettered;
                    stats.left_pending += done.left_pending;
                }
                // A panic leaves the messages of that group unacknowledged: they are claimed again after the idle time.
                Err(err) => tracing::error!(%err, "a group of ingest messages stopped unexpectedly"),
            }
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
                    if let Err(err) = self.core.bus.ensure_group().await {
                        tracing::error!(%err, "could not ensure the consumer group");
                    }
                }
            }
        }
        tracing::info!("ingest consumer stopped");
    }
}

enum Failure {
    Process(ProcessError),
    Sink(SinkError),
}

impl Core {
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
        let work = async {
            let batch = self.pipeline.process(payload).await.map_err(Failure::Process)?;
            self.sink.write(&batch).await.map_err(Failure::Sink)
        };
        match tokio::time::timeout(self.settings.message_timeout, work).await {
            Err(_) => {
                let detail = format!("no answer after {} seconds", self.settings.message_timeout.as_secs());
                tracing::error!(id = %entry.id, delivery = entry.delivery_count, detail, "message timed out");
                self.leave_pending(&entry, "timeout", &detail, stats);
            }
            Ok(Ok(())) => self.ack(&entry, stats).await,
            Ok(Err(Failure::Sink(SinkError::Rejected(detail)))) => {
                self.dead_letter(&entry, Rejection::new(reason::SINK_REJECTED, detail), stats)
                    .await;
            }
            Ok(Err(Failure::Sink(SinkError::Transient(detail)))) => {
                self.transient(&entry, "writer", &detail, stats).await;
            }
            Ok(Err(Failure::Process(ProcessError::Rejected(rejection)))) => {
                self.dead_letter(&entry, rejection, stats).await;
            }
            Ok(Err(Failure::Process(ProcessError::Transient(transient)))) => {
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

// The stream order is kept per Ad Account: messages of one (source, account) share a group, in the order they arrived.
// A message that cannot be read stands alone, so it never holds another one back.
fn group_by_account(entries: Vec<StreamEntry>) -> Vec<Vec<StreamEntry>> {
    let mut slots: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut groups: Vec<Vec<StreamEntry>> = Vec::new();
    for entry in entries {
        let key = account_key(&entry);
        match slots.get(&key) {
            Some(&slot) => groups[slot].push(entry),
            None => {
                slots.insert(key, groups.len());
                groups.push(vec![entry]);
            }
        }
    }
    groups
}

fn account_key(entry: &StreamEntry) -> String {
    let parsed = entry
        .payload()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text).ok());
    let part = |name: &str| {
        parsed
            .as_ref()
            .and_then(|value| value[name].as_str().map(str::to_owned))
    };
    match (part("source"), part("account_id")) {
        (Some(source), Some(account)) => format!("{source}/{account}"),
        _ => format!("entry/{}", entry.id),
    }
}

fn backoff(failures: u32) -> Duration {
    let factor = 2u32.saturating_pow(failures.saturating_sub(1).min(8));
    MIN_BACKOFF.saturating_mul(factor).min(MAX_BACKOFF)
}
