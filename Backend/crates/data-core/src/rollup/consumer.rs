// Reads the `events` stream in a consumer group of its own, so the Evaluation job can read the same stream in another
// group, and hands each event to the rollup. The delivery rules are those of the ingest consumer: an event that cannot
// be read or carries an impossible value goes to the dead-letter stream, an event the database or the cache could not
// take now stays pending and is claimed again after the idle time.

use std::sync::Arc;
use std::time::Duration;

use contracts::events_v1::Event;
use tokio::sync::watch;

use super::batch::{EventBatch, EventGroup};
use super::{Rollup, RollupError};
use crate::ingest::bus::{BusError, DeadLetter, StreamBus, StreamEntry};
use crate::ingest::consumer::{ConsumerSettings, TickStats};
use crate::ingest::error::reason;

pub mod code {
    pub const INVALID_EVENT_VALUE: &str = "invalid_event_value";
}

const MAX_BACKOFF: Duration = Duration::from_secs(10);
const MIN_BACKOFF: Duration = Duration::from_millis(100);

pub struct EventConsumer {
    bus: Arc<dyn StreamBus>,
    rollup: Arc<Rollup>,
    settings: ConsumerSettings,
}

impl EventConsumer {
    pub fn new(bus: Arc<dyn StreamBus>, rollup: Arc<Rollup>, settings: ConsumerSettings) -> Self {
        Self { bus, rollup, settings }
    }

    pub async fn ensure_group(&self) -> Result<(), BusError> {
        self.bus.ensure_group().await
    }

    // One pass: events that were given to a consumer and stayed unacknowledged first, then new ones. Only a stream
    // error reaches the caller.
    pub async fn tick(&self) -> Result<TickStats, BusError> {
        let mut stats = TickStats::default();
        let claimed = self
            .bus
            .claim_idle(self.settings.claim_min_idle, self.settings.batch_size)
            .await?;
        stats.claimed = claimed.len();
        self.handle_all(claimed, &mut stats).await;
        let fresh = self.bus.read_new(self.settings.batch_size, self.settings.block).await?;
        stats.read = fresh.len();
        self.handle_all(fresh, &mut stats).await;
        Ok(stats)
    }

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
                    tracing::error!(%err, ?delay, "events stream pass failed, retrying");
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
        tracing::info!("rollup event consumer stopped");
    }

    // Applies the entries of one read: mapping.changed and spend.revised events in one transaction per kind, the others
    // one by one. The order between them does not matter, because every event recomputes from the committed rows.
    async fn handle_all(&self, entries: Vec<StreamEntry>, stats: &mut TickStats) {
        let mut events: Vec<(StreamEntry, Event)> = Vec::with_capacity(entries.len());
        for entry in entries {
            if let Some(event) = self.parse(&entry, stats).await {
                events.push((entry, event));
            }
        }
        let mut batch = EventBatch::default();
        for (position, (entry, event)) in events.iter().enumerate() {
            if !batch.take(position, event) {
                self.handle(entry, event, stats).await;
            }
        }
        for group in batch.into_groups() {
            let positions = group.positions();
            if positions.len() > 1 {
                self.handle_group(&group, &positions, &events, stats).await;
            } else {
                self.handle_each(&positions, &events, stats).await;
            }
        }
    }

    async fn handle_group(
        &self,
        group: &EventGroup,
        positions: &[usize],
        events: &[(StreamEntry, Event)],
        stats: &mut TickStats,
    ) {
        match self.rollup.handle_group(group).await {
            Ok((report, left_out)) => {
                tracing::info!(
                    events = positions.len() - left_out.len(),
                    left_out = left_out.len(),
                    facts_updated = report.facts_updated,
                    rows_changed = report.rows_changed(),
                    store_ids_cleared = report.invalidated_store_ids.len(),
                    "events applied to the rollup together"
                );
                for position in positions.iter().filter(|position| !left_out.contains(position)) {
                    self.ack(&events[*position].0, stats).await;
                }
                self.handle_each(&left_out, events, stats).await;
            }
            // The database refused something in the group. One by one, only the event at fault stays pending.
            Err(RollupError::Database(err)) if err.as_database_error().is_some() => {
                tracing::warn!(events = positions.len(), %err, "events could not be applied together, trying one by one");
                self.handle_each(positions, events, stats).await;
            }
            Err(err) => {
                tracing::warn!(events = positions.len(), %err, "events left pending for a retry");
                stats.left_pending += positions.len();
            }
        }
    }

    async fn handle_each(&self, positions: &[usize], events: &[(StreamEntry, Event)], stats: &mut TickStats) {
        for position in positions {
            let (entry, event) = &events[*position];
            self.handle(entry, event, stats).await;
        }
    }

    // Reads the event of an entry. An entry that has none, or was delivered too often, goes to the dead-letter stream.
    async fn parse(&self, entry: &StreamEntry, stats: &mut TickStats) -> Option<Event> {
        if entry.delivery_count > self.settings.max_deliveries {
            let detail = format!(
                "delivered {} times without success, the limit is {}",
                entry.delivery_count, self.settings.max_deliveries
            );
            self.dead_letter(entry, reason::MAX_DELIVERIES_EXCEEDED, detail, stats)
                .await;
            return None;
        }
        let Some(payload) = entry.payload() else {
            let detail = "the stream entry has no payload field".to_owned();
            self.dead_letter(entry, reason::MALFORMED_MESSAGE, detail, stats).await;
            return None;
        };
        match serde_json::from_str(payload) {
            Ok(event) => Some(event),
            Err(err) => {
                self.dead_letter(entry, reason::MALFORMED_MESSAGE, err.to_string(), stats)
                    .await;
                None
            }
        }
    }

    async fn handle(&self, entry: &StreamEntry, event: &Event, stats: &mut TickStats) {
        match self.rollup.handle_event(event).await {
            Ok(report) => {
                tracing::info!(
                    id = %entry.id,
                    facts_updated = report.facts_updated,
                    rows_changed = report.rows_changed(),
                    store_ids_cleared = report.invalidated_store_ids.len(),
                    "event applied to the rollup"
                );
                self.ack(entry, stats).await;
            }
            Err(RollupError::Invalid(detail)) => {
                self.dead_letter(entry, code::INVALID_EVENT_VALUE, detail, stats).await;
            }
            Err(err) => {
                tracing::warn!(id = %entry.id, delivery = entry.delivery_count, %err, "event left pending for a retry");
                stats.left_pending += 1;
            }
        }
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
                tracing::warn!(id = %entry.id, reason = letter.code, detail = %letter.detail, "event dead-lettered");
                stats.dead_lettered += 1;
            }
            Err(err) => {
                tracing::error!(id = %entry.id, %err, "could not dead-letter, the event will be delivered again");
                stats.left_pending += 1;
            }
        }
    }
}

fn backoff(failures: u32) -> Duration {
    let factor = 2u32.saturating_pow(failures.saturating_sub(1).min(8));
    MIN_BACKOFF.saturating_mul(factor).min(MAX_BACKOFF)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_backoff_doubles_from_100_ms_up_to_ten_seconds() {
        assert_eq!(backoff(1), Duration::from_millis(100));
        assert_eq!(backoff(2), Duration::from_millis(200));
        assert_eq!(backoff(4), Duration::from_millis(800));
        assert_eq!(backoff(100), MAX_BACKOFF);
    }
}
