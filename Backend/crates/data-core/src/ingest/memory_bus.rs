// In-memory stream with the semantics the consumer relies on: entries are handed out once, stay pending until they are
// acknowledged or dead-lettered, and become claimable (with a higher delivery count) once marked idle.

use std::collections::BTreeMap;
use std::sync::Mutex;
use std::time::Duration;

use async_trait::async_trait;

use super::bus::{BusError, DeadLetter, PAYLOAD_FIELD, StreamBus, StreamEntry};

#[derive(Default)]
struct State {
    next_id: u64,
    unread: Vec<StreamEntry>,
    pending: BTreeMap<String, (StreamEntry, bool)>,
    acked: Vec<String>,
    dead: Vec<(StreamEntry, DeadLetter)>,
    fail_reads: u32,
    transient: BTreeMap<String, u32>,
}

#[derive(Default)]
pub struct MemoryBus {
    state: Mutex<State>,
}

impl MemoryBus {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&self, payload: &str) -> String {
        let mut fields = BTreeMap::new();
        fields.insert(PAYLOAD_FIELD.to_owned(), payload.to_owned());
        self.push_fields(fields)
    }

    pub fn push_fields(&self, fields: BTreeMap<String, String>) -> String {
        let mut state = self.state.lock().expect("bus lock");
        state.next_id += 1;
        let id = format!("{}-0", state.next_id);
        state.unread.push(StreamEntry {
            id: id.clone(),
            fields,
            delivery_count: 1,
        });
        id
    }

    // Pretends the idle time of every pending message has passed, so the next claim returns them.
    pub fn make_pending_idle(&self) {
        for (_, idle) in self.state.lock().expect("bus lock").pending.values_mut() {
            *idle = true;
        }
    }

    pub fn fail_next_reads(&self, count: u32) {
        self.state.lock().expect("bus lock").fail_reads = count;
    }

    pub fn acked(&self) -> Vec<String> {
        self.state.lock().expect("bus lock").acked.clone()
    }

    pub fn pending_ids(&self) -> Vec<String> {
        self.state.lock().expect("bus lock").pending.keys().cloned().collect()
    }

    pub fn unread_count(&self) -> usize {
        self.state.lock().expect("bus lock").unread.len()
    }

    pub fn dead_letters(&self) -> Vec<(StreamEntry, DeadLetter)> {
        self.state.lock().expect("bus lock").dead.clone()
    }
}

#[async_trait]
impl StreamBus for MemoryBus {
    async fn ensure_group(&self) -> Result<(), BusError> {
        Ok(())
    }

    async fn read_new(&self, count: usize, _block: Duration) -> Result<Vec<StreamEntry>, BusError> {
        let mut state = self.state.lock().expect("bus lock");
        if state.fail_reads > 0 {
            state.fail_reads -= 1;
            return Err(BusError("connection reset".to_owned()));
        }
        let take = count.min(state.unread.len());
        let entries: Vec<StreamEntry> = state.unread.drain(..take).collect();
        for entry in &entries {
            state.pending.insert(entry.id.clone(), (entry.clone(), false));
        }
        Ok(entries)
    }

    async fn claim_idle(&self, _min_idle: Duration, count: usize) -> Result<Vec<StreamEntry>, BusError> {
        let mut state = self.state.lock().expect("bus lock");
        let mut claimed = Vec::new();
        for (entry, idle) in state.pending.values_mut() {
            if *idle && claimed.len() < count {
                entry.delivery_count += 1;
                *idle = false;
                claimed.push(entry.clone());
            }
        }
        Ok(claimed)
    }

    async fn ack(&self, id: &str) -> Result<(), BusError> {
        let mut state = self.state.lock().expect("bus lock");
        state.transient.remove(id);
        if state.pending.remove(id).is_some() {
            state.acked.push(id.to_owned());
        }
        Ok(())
    }

    async fn dead_letter(&self, entry: &StreamEntry, letter: &DeadLetter) -> Result<(), BusError> {
        let mut state = self.state.lock().expect("bus lock");
        state.transient.remove(&entry.id);
        state.pending.remove(&entry.id);
        state.dead.push((entry.clone(), letter.clone()));
        Ok(())
    }

    async fn transient_failures(&self, id: &str) -> Result<u32, BusError> {
        Ok(self
            .state
            .lock()
            .expect("bus lock")
            .transient
            .get(id)
            .copied()
            .unwrap_or(0))
    }

    async fn record_transient_failure(&self, id: &str) -> Result<u32, BusError> {
        let mut state = self.state.lock().expect("bus lock");
        let total = state.transient.entry(id.to_owned()).or_insert(0);
        *total += 1;
        Ok(*total)
    }
}
