use std::collections::BTreeMap;
use std::fmt;
use std::time::Duration;

use async_trait::async_trait;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BusError(pub String);

impl fmt::Display for BusError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "stream error: {}", self.0)
    }
}

impl std::error::Error for BusError {}

pub const PAYLOAD_FIELD: &str = "payload";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StreamEntry {
    pub id: String,
    pub fields: BTreeMap<String, String>,
    // 1 for a first delivery; counts every claim of a message that was delivered before and never acknowledged.
    pub delivery_count: u32,
}

impl StreamEntry {
    pub fn payload(&self) -> Option<&str> {
        self.fields.get(PAYLOAD_FIELD).map(String::as_str)
    }
}

// Why a message left the stream without being processed. It lands on the dead-letter stream next to what the stream
// held, so an operator can read the reason and replay the message once the cause is fixed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeadLetter {
    pub code: &'static str,
    pub detail: String,
    pub issues_json: Option<String>,
    pub issue_total: usize,
    pub delivery_count: u32,
}

#[async_trait]
pub trait StreamBus: Send + Sync {
    async fn ensure_group(&self) -> Result<(), BusError>;
    // XREADGROUP for messages nobody has been given yet; waits up to `block` when there are none.
    async fn read_new(&self, count: usize, block: Duration) -> Result<Vec<StreamEntry>, BusError>;
    // XAUTOCLAIM for messages that were given to a consumer and stayed unacknowledged for `min_idle`.
    async fn claim_idle(&self, min_idle: Duration, count: usize) -> Result<Vec<StreamEntry>, BusError>;
    async fn ack(&self, id: &str) -> Result<(), BusError>;
    // Copies the message and the reason to the dead-letter stream and acknowledges it, in one atomic step.
    async fn dead_letter(&self, entry: &StreamEntry, letter: &DeadLetter) -> Result<(), BusError>;
    // Transient failures seen for this message so far. Kept apart from delivery_count so a platform or storage outage
    // does not use up the rejection budget; it is durable so a restart does not reset it.
    async fn transient_failures(&self, id: &str) -> Result<u32, BusError>;
    // Records one more transient failure and returns the new total.
    async fn record_transient_failure(&self, id: &str) -> Result<u32, BusError>;
}
