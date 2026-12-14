use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use async_trait::async_trait;
use redis::aio::ConnectionManager;
use redis::streams::{StreamReadOptions, StreamReadReply};
use redis::{AsyncCommands, Value};
use sha2::{Digest, Sha256};

pub const CACHE_TTL_SECONDS: u64 = 15 * 60;
pub const DEFAULT_KEY_PREFIX: &str = "export:cost";
pub const INVALIDATION_GROUP: &str = "export-cache";

// Cost Export responses are cached per request and dropped as a whole: a generation counter is part of every key, so
// an invalidation is one INCR and the old entries age out through their TTL.
#[async_trait]
pub trait ExportCache: Send + Sync {
    // None when the cache cannot be reached; the caller then serves without it.
    async fn generation(&self) -> Option<u64>;
    async fn get(&self, generation: u64, identity: &str) -> Option<String>;
    async fn put(&self, generation: u64, identity: &str, body: &str);
    async fn invalidate(&self);
}

fn digest(identity: &str) -> String {
    Sha256::digest(identity.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub struct NoCache;

#[async_trait]
impl ExportCache for NoCache {
    async fn generation(&self) -> Option<u64> {
        None
    }

    async fn get(&self, _generation: u64, _identity: &str) -> Option<String> {
        None
    }

    async fn put(&self, _generation: u64, _identity: &str, _body: &str) {}

    async fn invalidate(&self) {}
}

#[derive(Default)]
struct MemoryState {
    generation: u64,
    entries: HashMap<(u64, String), String>,
}

#[derive(Default)]
pub struct MemoryCache {
    state: Mutex<MemoryState>,
}

#[async_trait]
impl ExportCache for MemoryCache {
    async fn generation(&self) -> Option<u64> {
        self.state.lock().ok().map(|state| state.generation)
    }

    async fn get(&self, generation: u64, identity: &str) -> Option<String> {
        let state = self.state.lock().ok()?;
        state.entries.get(&(generation, identity.to_owned())).cloned()
    }

    async fn put(&self, generation: u64, identity: &str, body: &str) {
        if let Ok(mut state) = self.state.lock() {
            state.entries.insert((generation, identity.to_owned()), body.to_owned());
        }
    }

    async fn invalidate(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.generation += 1;
            state.entries.clear();
        }
    }
}

#[derive(Clone)]
pub struct RedisCache {
    connection: ConnectionManager,
    prefix: String,
}

impl RedisCache {
    pub async fn connect(url: &str, prefix: &str) -> Result<Self, redis::RedisError> {
        let connection = redis::Client::open(url)?.get_connection_manager().await?;
        Ok(Self::new(connection, prefix))
    }

    pub fn new(connection: ConnectionManager, prefix: &str) -> Self {
        Self {
            connection,
            prefix: prefix.to_owned(),
        }
    }

    fn generation_key(&self) -> String {
        format!("{}:gen", self.prefix)
    }

    fn entry_key(&self, generation: u64, identity: &str) -> String {
        format!("{}:{generation}:{}", self.prefix, digest(identity))
    }
}

#[async_trait]
impl ExportCache for RedisCache {
    async fn generation(&self) -> Option<u64> {
        let mut connection = self.connection.clone();
        match connection.get::<_, Option<u64>>(self.generation_key()).await {
            Ok(generation) => Some(generation.unwrap_or(0)),
            Err(error) => {
                tracing::warn!(%error, "export cache unavailable");
                None
            }
        }
    }

    async fn get(&self, generation: u64, identity: &str) -> Option<String> {
        let mut connection = self.connection.clone();
        match connection
            .get::<_, Option<String>>(self.entry_key(generation, identity))
            .await
        {
            Ok(body) => body,
            Err(error) => {
                tracing::warn!(%error, "export cache read failed");
                None
            }
        }
    }

    async fn put(&self, generation: u64, identity: &str, body: &str) {
        let mut connection = self.connection.clone();
        let stored: redis::RedisResult<()> = connection
            .set_ex(self.entry_key(generation, identity), body, CACHE_TTL_SECONDS)
            .await;
        if let Err(error) = stored {
            tracing::warn!(%error, "export cache write failed");
        }
    }

    async fn invalidate(&self) {
        let mut connection = self.connection.clone();
        let bumped: redis::RedisResult<u64> = connection.incr(self.generation_key(), 1).await;
        if let Err(error) = bumped {
            tracing::warn!(%error, "export cache invalidation failed");
        }
    }
}

pub const INVALIDATING_EVENT_TYPES: [&str; 4] = ["spend.revised", "fx.updated", "mapping.changed", "anomaly.released"];

// Only the type decides, not the full contract shape: a malformed but recognisable event still drops the cache, since
// serving a stale Cost Export costs more than a recompute. A cohort batch only touches cohort data.
pub fn invalidates(payload: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(payload)
        .ok()
        .and_then(|value| value.get("type").and_then(|kind| kind.as_str().map(str::to_owned)))
        .is_some_and(|kind| INVALIDATING_EVENT_TYPES.contains(&kind.as_str()))
}

pub async fn handle_payload(cache: &dyn ExportCache, payload: &str) {
    if invalidates(payload) {
        cache.invalidate().await;
    }
}

fn payload_of(value: &Value) -> Option<String> {
    match value {
        Value::BulkString(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        Value::SimpleString(text) => Some(text.clone()),
        _ => None,
    }
}

// Reads the events stream with its own consumer group, so it never competes with the other data-core consumers.
// Entries delivered but not acknowledged before a restart are read again first; invalidating twice is harmless.
pub async fn run_invalidation_listener(
    connection: ConnectionManager,
    cache: std::sync::Arc<dyn ExportCache>,
    stream: &str,
    consumer: &str,
    block: Duration,
) {
    let mut connection = connection;
    let created: redis::RedisResult<()> = connection.xgroup_create_mkstream(stream, INVALIDATION_GROUP, "$").await;
    if let Err(error) = created
        && error.code() != Some("BUSYGROUP")
    {
        tracing::error!(%error, "export cache listener could not create its group");
        return;
    }
    let mut cursor = "0".to_owned();
    loop {
        let options = StreamReadOptions::default()
            .group(INVALIDATION_GROUP, consumer)
            .count(100)
            .block(block.as_millis() as usize);
        let reply: redis::RedisResult<Option<StreamReadReply>> =
            connection.xread_options(&[stream], &[cursor.as_str()], &options).await;
        let entries = match reply {
            Ok(reply) => reply
                .map(|reply| reply.keys.into_iter().flat_map(|key| key.ids).collect::<Vec<_>>())
                .unwrap_or_default(),
            Err(error) => {
                tracing::warn!(%error, "export cache listener read failed");
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
        };
        if entries.is_empty() && cursor != ">" {
            cursor = ">".to_owned();
            continue;
        }
        for entry in entries {
            if let Some(payload) = entry.map.get("payload").and_then(payload_of) {
                handle_payload(cache.as_ref(), &payload).await;
            }
            let acked: redis::RedisResult<u64> = connection.xack(stream, INVALIDATION_GROUP, &[&entry.id]).await;
            if let Err(error) = acked {
                tracing::warn!(%error, "export cache listener could not acknowledge");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn invalidation_makes_older_entries_unreachable() {
        let cache = MemoryCache::default();
        let generation = cache.generation().await.unwrap();
        cache.put(generation, "a", "body").await;
        assert_eq!(cache.get(generation, "a").await.as_deref(), Some("body"));
        cache.invalidate().await;
        let next = cache.generation().await.unwrap();
        assert_ne!(generation, next);
        assert_eq!(cache.get(next, "a").await, None);
    }

    #[tokio::test]
    async fn only_the_four_change_events_invalidate() {
        let cache = MemoryCache::default();
        for kind in ["cohort.batch.completed", "unknown.thing"] {
            handle_payload(&cache, &format!(r#"{{"type":"{kind}"}}"#)).await;
        }
        handle_payload(&cache, "not json").await;
        handle_payload(&cache, r#"{"no":"type"}"#).await;
        assert_eq!(cache.generation().await, Some(0));
        for (index, kind) in INVALIDATING_EVENT_TYPES.iter().enumerate() {
            handle_payload(&cache, &format!(r#"{{"type":"{kind}"}}"#)).await;
            assert_eq!(cache.generation().await, Some(index as u64 + 1), "{kind}");
        }
    }
}
