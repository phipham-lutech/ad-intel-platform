use std::fmt;
use std::sync::Mutex;
use std::time::Duration;

use async_trait::async_trait;
use chrono::{DateTime, SecondsFormat, Utc};
use contracts::events_v1::SpendRevised;
use redis::aio::ConnectionManager;
use sqlx::types::Uuid;
use sqlx::{PgConnection, PgPool};
use tokio::sync::watch;

use super::facts::RevisionDraft;
use super::failure::Failure;

pub const EVENTS_STREAM: &str = "events";
pub const PAYLOAD_FIELD: &str = "payload";
const STREAM_MAX_LEN: usize = 100_000;
const DEFAULT_BATCH: i64 = 100;
const IDLE_PAUSE: Duration = Duration::from_millis(500);
const FAILURE_PAUSE: Duration = Duration::from_secs(5);

// Stores `spend.revised` in the same transaction as the revision it announces. The relay publishes it after the commit,
// so a stream outage delays the event but a committed revision always ends up announced (at least once).
pub(super) async fn enqueue_spend_revised(
    conn: &mut PgConnection,
    platform_code: &str,
    ad_account_id: Uuid,
    draft: &RevisionDraft,
    occurred_at: DateTime<Utc>,
) -> Result<(), Failure> {
    let event_id: Uuid = sqlx::query_scalar("SELECT gen_random_uuid()")
        .fetch_one(&mut *conn)
        .await?;
    let value = serde_json::json!({
        "schema_version": 1,
        "type": "spend.revised",
        "event_id": event_id.to_string(),
        "occurred_at": occurred_at.to_rfc3339_opts(SecondsFormat::Millis, true),
        "reporting_date": draft.reporting_date.to_string(),
        "ad_account_id": ad_account_id.to_string(),
        "platform_code": platform_code,
        "old_spend_usd": format!("{:.4}", draft.old_spend_usd),
        "new_spend_usd": format!("{:.4}", draft.new_spend_usd),
        "app_ids": draft.app_ids.iter().map(Uuid::to_string).collect::<Vec<_>>(),
    });
    let event = contracts::runtime::from_value_located::<SpendRevised>(value)
        .map_err(|detail| Failure::Invalid(format!("spend.revised does not match events.v1: {detail}")))?;
    let payload = serde_json::to_value(&event)
        .map_err(|err| Failure::Invalid(format!("spend.revised cannot be serialized: {err}")))?;
    sqlx::query("INSERT INTO event_outbox (event_id, event_type, payload) VALUES ($1, 'spend.revised', $2)")
        .bind(event_id)
        .bind(payload)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublishError(pub String);

impl fmt::Display for PublishError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "event publish failed: {}", self.0)
    }
}

impl std::error::Error for PublishError {}

#[async_trait]
pub trait EventPublisher: Send + Sync {
    // `payload` is the events.v1 JSON text. A consumer must treat a repeated event_id as a no-op.
    async fn publish(&self, payload: &str) -> Result<(), PublishError>;
}

pub struct RedisEventPublisher {
    connection: ConnectionManager,
    stream: String,
}

impl RedisEventPublisher {
    pub async fn connect(url: &str, stream: &str) -> Result<Self, PublishError> {
        let client = redis::Client::open(url).map_err(|err| PublishError(err.to_string()))?;
        let connection = client
            .get_connection_manager()
            .await
            .map_err(|err| PublishError(err.to_string()))?;
        Ok(Self {
            connection,
            stream: stream.to_owned(),
        })
    }
}

#[async_trait]
impl EventPublisher for RedisEventPublisher {
    async fn publish(&self, payload: &str) -> Result<(), PublishError> {
        let mut connection = self.connection.clone();
        let _: String = redis::cmd("XADD")
            .arg(&self.stream)
            .arg("MAXLEN")
            .arg("~")
            .arg(STREAM_MAX_LEN)
            .arg("*")
            .arg(PAYLOAD_FIELD)
            .arg(payload)
            .query_async(&mut connection)
            .await
            .map_err(|err| PublishError(err.to_string()))?;
        Ok(())
    }
}

// Keeps what it was given, for tests and for running without Redis. `failing_after(n)` accepts `n` events and then
// refuses every one until `recover` is called.
#[derive(Default)]
pub struct MemoryEventPublisher {
    state: Mutex<MemoryState>,
}

#[derive(Default)]
struct MemoryState {
    sent: Vec<String>,
    fail_after: Option<usize>,
}

impl MemoryEventPublisher {
    pub fn failing_after(accepted: usize) -> Self {
        Self {
            state: Mutex::new(MemoryState {
                sent: Vec::new(),
                fail_after: Some(accepted),
            }),
        }
    }

    pub fn recover(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.fail_after = None;
        }
    }

    pub fn sent(&self) -> Vec<String> {
        self.state.lock().map(|state| state.sent.clone()).unwrap_or_default()
    }
}

#[async_trait]
impl EventPublisher for MemoryEventPublisher {
    async fn publish(&self, payload: &str) -> Result<(), PublishError> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| PublishError("publisher state is poisoned".to_owned()))?;
        if state.fail_after.is_some_and(|accepted| state.sent.len() >= accepted) {
            return Err(PublishError("the stream is down".to_owned()));
        }
        state.sent.push(payload.to_owned());
        Ok(())
    }
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DrainReport {
    pub published: usize,
    // The publisher refused an event: it and everything after it stays pending for the next pass.
    pub stalled: bool,
}

// Moves events from event_outbox to the stream. Rows are locked with SKIP LOCKED, so two relays never publish the same
// row at once; a crash between publishing and marking only repeats an event, which consumers ignore by event_id.
pub struct OutboxRelay {
    pool: PgPool,
    publisher: std::sync::Arc<dyn EventPublisher>,
    batch_size: i64,
}

impl OutboxRelay {
    pub fn new(pool: PgPool, publisher: std::sync::Arc<dyn EventPublisher>) -> Self {
        Self {
            pool,
            publisher,
            batch_size: DEFAULT_BATCH,
        }
    }

    pub fn with_batch_size(mut self, batch_size: i64) -> Self {
        self.batch_size = batch_size.max(1);
        self
    }

    pub async fn drain_once(&self) -> Result<DrainReport, sqlx::Error> {
        let mut tx = self.pool.begin().await?;
        let pending: Vec<(i64, serde_json::Value)> = sqlx::query_as(
            "SELECT id, payload FROM event_outbox WHERE published_at IS NULL ORDER BY id LIMIT $1 \
             FOR UPDATE SKIP LOCKED",
        )
        .bind(self.batch_size)
        .fetch_all(&mut *tx)
        .await?;
        let mut done: Vec<i64> = Vec::with_capacity(pending.len());
        let mut stalled = false;
        for (id, payload) in pending {
            if let Err(err) = self.publisher.publish(&payload.to_string()).await {
                tracing::warn!(%err, id, "event relay paused, the rest stays in the outbox");
                stalled = true;
                break;
            }
            done.push(id);
        }
        if !done.is_empty() {
            sqlx::query("UPDATE event_outbox SET published_at = now() WHERE id = ANY($1)")
                .bind(&done)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(DrainReport {
            published: done.len(),
            stalled,
        })
    }

    // Drains until `shutdown` turns true, resting when there is nothing to send and after a failure.
    pub async fn run(&self, mut shutdown: watch::Receiver<bool>) {
        while !*shutdown.borrow() {
            let pause = match self.drain_once().await {
                Ok(report) if report.stalled => FAILURE_PAUSE,
                Ok(report) if report.published == 0 => IDLE_PAUSE,
                Ok(_) => Duration::ZERO,
                Err(err) => {
                    tracing::error!(%err, "event relay pass failed");
                    FAILURE_PAUSE
                }
            };
            tokio::select! {
                () = tokio::time::sleep(pause) => {}
                changed = shutdown.changed() => {
                    if changed.is_err() {
                        break;
                    }
                }
            }
        }
        tracing::info!("event relay stopped");
    }
}
