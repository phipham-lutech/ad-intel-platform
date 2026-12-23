use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use contracts::events_v1::Event;
use sqlx::PgPool;
use tokio::sync::watch;

use super::announce::daily_completed;
use super::run::{RunError, RunSettings, RunSummary, run_evaluation};
use super::trigger::{EvalTrigger, trigger_of};
use crate::eval::lift::compute_and_store_lift;
use crate::ingest::bus::{BusError, DeadLetter, StreamBus, StreamEntry};
use crate::ingest::consumer::{ConsumerSettings, TickStats};
use crate::ingest::error::reason;
use crate::ingest::events::EventPublisher;

pub const INVALID_EVENT: &str = "invalid_event";

const MAX_BACKOFF: Duration = Duration::from_secs(10);
const MIN_BACKOFF: Duration = Duration::from_millis(100);

#[async_trait]
pub trait EvaluationRunner: Send + Sync {
    async fn run(&self, trigger: &EvalTrigger) -> Result<RunSummary, RunError>;
}

// Runs the daily Evaluation on Postgres for the Apps and the Reporting Date of the event, then replaces the Lift of that
// date, which reads the Evaluations of every App.
pub struct PgEvaluationRunner {
    pool: PgPool,
    settings: RunSettings,
}

impl PgEvaluationRunner {
    pub fn new(pool: PgPool, settings: RunSettings) -> Self {
        Self { pool, settings }
    }
}

#[async_trait]
impl EvaluationRunner for PgEvaluationRunner {
    async fn run(&self, trigger: &EvalTrigger) -> Result<RunSummary, RunError> {
        let mut summary = run_evaluation(
            &self.pool,
            trigger.eval_date,
            trigger.as_of,
            Some(&trigger.app_ids),
            &self.settings,
        )
        .await?;
        summary.lift_rows = compute_and_store_lift(&self.pool, trigger.eval_date).await?;
        Ok(summary)
    }
}

// Reads the `events` stream with its own consumer group, so it sees every event whichever other service reads it too,
// runs the daily Evaluation for each `cohort.batch.completed` and announces `evaluation.daily-completed` once it is
// stored. Every other event is acknowledged and ignored. An event that cannot be read goes to the dead-letter stream; one
// whose run or announcement failed stays pending and is delivered again (the run is idempotent per eval date and the
// announcement keeps its event id, so a second delivery is safe) until the delivery limit.
pub struct EvaluationListener {
    bus: Arc<dyn StreamBus>,
    runner: Arc<dyn EvaluationRunner>,
    events: Arc<dyn EventPublisher>,
    settings: ConsumerSettings,
}

impl EvaluationListener {
    pub fn new(
        bus: Arc<dyn StreamBus>,
        runner: Arc<dyn EvaluationRunner>,
        events: Arc<dyn EventPublisher>,
        settings: ConsumerSettings,
    ) -> Self {
        Self {
            bus,
            runner,
            events,
            settings,
        }
    }

    pub async fn ensure_group(&self) -> Result<(), BusError> {
        self.bus.ensure_group().await
    }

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
        Ok(stats)
    }

    // Runs until `shutdown` turns true; a stream outage is retried with a growing delay.
    pub async fn run(&self, mut shutdown: watch::Receiver<bool>) {
        let mut failures: u32 = 0;
        while !*shutdown.borrow() {
            match self.tick().await {
                Ok(_) => {
                    failures = 0;
                    tokio::task::yield_now().await;
                }
                Err(err) => {
                    failures = failures.saturating_add(1);
                    let delay = backoff(failures);
                    tracing::error!(%err, ?delay, "evaluation event pass failed, retrying");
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
        tracing::info!("evaluation listener stopped");
    }

    async fn handle(&self, entry: StreamEntry, stats: &mut TickStats) {
        if entry.delivery_count > self.settings.max_deliveries {
            let detail = format!(
                "delivered {} times without success, the limit is {}",
                entry.delivery_count, self.settings.max_deliveries
            );
            self.dead_letter(&entry, reason::MAX_DELIVERIES_EXCEEDED, detail, stats)
                .await;
            return;
        }
        let Some(payload) = entry.payload() else {
            self.dead_letter(
                &entry,
                reason::MALFORMED_MESSAGE,
                "the stream entry has no payload field".to_owned(),
                stats,
            )
            .await;
            return;
        };
        let event: Event = match serde_json::from_str(payload) {
            Ok(event) => event,
            Err(error) => {
                self.dead_letter(&entry, INVALID_EVENT, error.to_string(), stats).await;
                return;
            }
        };
        let trigger = match trigger_of(&event) {
            Ok(Some(trigger)) => trigger,
            Ok(None) => {
                self.ack(&entry, stats).await;
                return;
            }
            Err(error) => {
                self.dead_letter(&entry, INVALID_EVENT, error.to_string(), stats).await;
                return;
            }
        };
        match self.runner.run(&trigger).await {
            Ok(summary) => {
                tracing::info!(
                    event_id = %trigger.event_id,
                    eval_date = %trigger.eval_date,
                    scopes = summary.scopes_evaluated,
                    skipped = summary.skipped.len(),
                    evaluations = summary.evaluations,
                    label_changes = summary.label_changes,
                    lift_rows = summary.lift_rows,
                    "daily evaluation finished"
                );
                if let Err(error) = self.announce(&trigger).await {
                    tracing::warn!(
                        id = %entry.id,
                        delivery = entry.delivery_count,
                        %error,
                        "could not announce the daily evaluation, the event stays pending for a retry"
                    );
                    stats.left_pending += 1;
                    return;
                }
                self.ack(&entry, stats).await;
            }
            Err(error) => {
                tracing::warn!(
                    id = %entry.id,
                    delivery = entry.delivery_count,
                    %error,
                    "daily evaluation failed, the event stays pending for a retry"
                );
                stats.left_pending += 1;
            }
        }
    }

    async fn announce(&self, trigger: &EvalTrigger) -> Result<(), BusError> {
        self.events.publish(&daily_completed(trigger, Utc::now())?).await
    }

    async fn ack(&self, entry: &StreamEntry, stats: &mut TickStats) {
        match self.bus.ack(&entry.id).await {
            Ok(()) => stats.acked += 1,
            Err(err) => {
                tracing::error!(id = %entry.id, %err, "could not acknowledge, the event will be delivered again");
                stats.left_pending += 1;
            }
        }
    }

    async fn dead_letter(&self, entry: &StreamEntry, code: &'static str, detail: String, stats: &mut TickStats) {
        let letter = DeadLetter {
            code,
            detail,
            issues_json: None,
            issue_total: 0,
            delivery_count: entry.delivery_count,
        };
        match self.bus.dead_letter(entry, &letter).await {
            Ok(()) => {
                tracing::warn!(id = %entry.id, reason = code, "event moved to the dead-letter stream");
                stats.dead_lettered += 1;
            }
            Err(err) => {
                tracing::error!(id = %entry.id, %err, "could not dead-letter, the event will be delivered again");
                stats.left_pending += 1;
            }
        }
    }
}

pub(super) fn backoff(failures: u32) -> Duration {
    let factor = 2u32.saturating_pow(failures.saturating_sub(1).min(8));
    MIN_BACKOFF.saturating_mul(factor).min(MAX_BACKOFF)
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use serde_json::json;

    use super::*;
    use crate::ingest::events::RecordingEvents;
    use crate::ingest::memory_bus::MemoryBus;

    #[derive(Default)]
    struct FakeRunner {
        runs: Mutex<Vec<EvalTrigger>>,
        fail: Mutex<bool>,
    }

    #[async_trait]
    impl EvaluationRunner for FakeRunner {
        async fn run(&self, trigger: &EvalTrigger) -> Result<RunSummary, RunError> {
            if *self.fail.lock().unwrap() {
                return Err(RunError::Database(sqlx::Error::PoolTimedOut));
            }
            self.runs.lock().unwrap().push(trigger.clone());
            Ok(RunSummary::default())
        }
    }

    fn cohort_event() -> String {
        json!({
            "schema_version": 1,
            "type": "cohort.batch.completed",
            "event_id": "00000000-0000-0000-0000-0000000000e1",
            "occurred_at": "2026-12-14T20:00:00.000Z",
            "batch": "cohort_maturity",
            "install_dates": {"from": "2026-12-01", "to": "2026-12-13"},
            "app_ids": ["00000000-0000-0000-0000-0000000000a1"],
        })
        .to_string()
    }

    fn other_event() -> String {
        json!({
            "schema_version": 1,
            "type": "mapping.changed",
            "event_id": "00000000-0000-0000-0000-0000000000e2",
            "occurred_at": "2026-12-14T20:00:00.000Z",
            "campaign_id": "00000000-0000-0000-0000-0000000000c1",
            "previous_app_id": null,
            "app_id": null,
            "app_mapping_source": "platform",
        })
        .to_string()
    }

    fn listener(bus: &Arc<MemoryBus>, runner: &Arc<FakeRunner>) -> EvaluationListener {
        announcing_listener(bus, runner, &Arc::new(RecordingEvents::default()))
    }

    fn announcing_listener(
        bus: &Arc<MemoryBus>,
        runner: &Arc<FakeRunner>,
        events: &Arc<RecordingEvents>,
    ) -> EvaluationListener {
        let events: Arc<dyn EventPublisher> = Arc::clone(events) as Arc<dyn EventPublisher>;
        let bus: Arc<dyn StreamBus> = Arc::clone(bus) as Arc<dyn StreamBus>;
        let runner: Arc<dyn EvaluationRunner> = Arc::clone(runner) as Arc<dyn EvaluationRunner>;
        EvaluationListener::new(
            bus,
            runner,
            events,
            ConsumerSettings {
                batch_size: 10,
                block: Duration::from_millis(1),
                claim_min_idle: Duration::from_millis(1),
                max_deliveries: 3,
                ..ConsumerSettings::default()
            },
        )
    }

    #[tokio::test]
    async fn a_cohort_batch_runs_the_evaluation_for_its_apps_and_is_acknowledged() {
        let bus = Arc::new(MemoryBus::new());
        let runner = Arc::new(FakeRunner::default());
        let id = bus.push(&cohort_event());

        let stats = listener(&bus, &runner).tick().await.unwrap();

        let runs = runner.runs.lock().unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].eval_date.to_string(), "2026-12-15");
        assert_eq!(runs[0].app_ids.len(), 1);
        assert_eq!(bus.acked(), vec![id]);
        assert_eq!(stats.acked, 1);
    }

    #[tokio::test]
    async fn a_finished_evaluation_is_announced_for_the_jobs_that_follow_it() {
        let bus = Arc::new(MemoryBus::new());
        let events = Arc::new(RecordingEvents::default());
        bus.push(&cohort_event());
        bus.push(&other_event());

        announcing_listener(&bus, &Arc::new(FakeRunner::default()), &events)
            .tick()
            .await
            .unwrap();

        let published = events.published.lock().unwrap();
        assert_eq!(published.len(), 1);
        let Event::EvaluationDailyCompleted(event) = &published[0] else {
            panic!("unexpected event {:?}", published[0]);
        };
        assert_eq!(event.eval_date.as_str(), "2026-12-15");
    }

    #[tokio::test]
    async fn a_failed_run_announces_nothing_and_a_failed_announcement_is_retried() {
        let bus = Arc::new(MemoryBus::new());
        let runner = Arc::new(FakeRunner::default());
        let events = Arc::new(RecordingEvents::default());
        let id = bus.push(&cohort_event());
        let listener = announcing_listener(&bus, &runner, &events);

        *runner.fail.lock().unwrap() = true;
        assert_eq!(listener.tick().await.unwrap().left_pending, 1);
        assert!(events.published.lock().unwrap().is_empty());

        *runner.fail.lock().unwrap() = false;
        *events.fail.lock().unwrap() = true;
        bus.make_pending_idle();
        assert_eq!(listener.tick().await.unwrap().left_pending, 1);
        assert!(bus.acked().is_empty());

        *events.fail.lock().unwrap() = false;
        bus.make_pending_idle();
        listener.tick().await.unwrap();
        assert_eq!(events.published.lock().unwrap().len(), 1);
        assert_eq!(bus.acked(), vec![id]);
    }

    #[tokio::test]
    async fn other_events_are_acknowledged_without_a_run() {
        let bus = Arc::new(MemoryBus::new());
        let runner = Arc::new(FakeRunner::default());
        bus.push(&other_event());

        let stats = listener(&bus, &runner).tick().await.unwrap();

        assert!(runner.runs.lock().unwrap().is_empty());
        assert_eq!(stats.acked, 1);
    }

    #[tokio::test]
    async fn an_unreadable_event_is_dead_lettered() {
        let bus = Arc::new(MemoryBus::new());
        let runner = Arc::new(FakeRunner::default());
        bus.push("{\"type\": \"cohort.batch.completed\"}");
        bus.push_fields(std::collections::BTreeMap::new());

        let stats = listener(&bus, &runner).tick().await.unwrap();

        let dead = bus.dead_letters();
        assert_eq!(stats.dead_lettered, 2);
        assert_eq!(dead[0].1.code, INVALID_EVENT);
        assert_eq!(dead[1].1.code, reason::MALFORMED_MESSAGE);
        assert!(runner.runs.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_failed_run_stays_pending_and_is_run_again_until_the_delivery_limit() {
        let bus = Arc::new(MemoryBus::new());
        let runner = Arc::new(FakeRunner::default());
        let id = bus.push(&cohort_event());
        *runner.fail.lock().unwrap() = true;
        let listener = listener(&bus, &runner);

        let first = listener.tick().await.unwrap();
        assert_eq!(first.left_pending, 1);
        assert_eq!(bus.pending_ids(), vec![id.clone()]);

        *runner.fail.lock().unwrap() = false;
        bus.make_pending_idle();
        let retried = listener.tick().await.unwrap();
        assert_eq!(retried.claimed, 1);
        assert_eq!(runner.runs.lock().unwrap().len(), 1);
        assert_eq!(bus.acked(), vec![id]);
    }

    #[tokio::test]
    async fn an_event_that_keeps_failing_is_dead_lettered_after_the_delivery_limit() {
        let bus = Arc::new(MemoryBus::new());
        let runner = Arc::new(FakeRunner::default());
        bus.push(&cohort_event());
        *runner.fail.lock().unwrap() = true;
        let listener = listener(&bus, &runner);

        for _ in 0..4 {
            listener.tick().await.unwrap();
            bus.make_pending_idle();
        }

        let dead = bus.dead_letters();
        assert_eq!(dead.len(), 1);
        assert_eq!(dead[0].1.code, reason::MAX_DELIVERIES_EXCEEDED);
    }
}
