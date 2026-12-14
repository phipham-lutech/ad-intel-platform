use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

use async_trait::async_trait;
use chrono::NaiveDate;
use redis::AsyncCommands;
use redis::aio::ConnectionManager;
use rust_decimal::Decimal;
use sha2::{Digest, Sha256};

use crate::rollup::cache::{CacheError, CostExportCache, generation_key};

pub const CACHE_TTL_SECONDS: u64 = 15 * 60;
pub const DEFAULT_KEY_PREFIX: &str = "export:cost";

// Cost Export responses are cached per request under the generation of their bundle id (FR-EXP-01, spec 7.5b). The
// rollup owns the counter `cost_export:gen:<bundle>` and bumps it after it commits a change to agg_app_hourly_spend
// (spend.revised, fx.updated, mapping.changed, held rows written after anomaly.released), so the export never reads
// the event stream itself. The generation is read before the rollup rows: a request that races a commit stores its
// entry under the old generation, which nobody reads any more, and the entry ages out through its TTL.
#[async_trait]
pub trait ExportCache: Send + Sync {
    // None when the cache cannot be reached; the caller then serves without it.
    async fn generation(&self, bundle_id: &str) -> Option<u64>;
    async fn get(&self, bundle_id: &str, generation: u64, identity: &str) -> Option<String>;
    async fn put(&self, bundle_id: &str, generation: u64, identity: &str, body: &str);
}

fn digest(identity: &str) -> String {
    Sha256::digest(identity.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

// A VND export converts every row at request time with the day rates of its range, whatever the currency the spend was
// delivered in, so the rollup's invalidation never sees a rate that lands for an App with only USD spend. The rates the
// body was built from, keyed by day (a day without a rate of its own takes the nearest earlier one and is provisional),
// are folded into the identity: any new, changed or overridden rate gives another key.
pub fn fx_identity(rates: &BTreeMap<NaiveDate, Decimal>) -> String {
    let mut parts = String::new();
    for (date, rate) in rates {
        parts.push_str(&format!("{date}={};", rate.normalize()));
    }
    digest(&parts)
}

pub struct NoCache;

#[async_trait]
impl ExportCache for NoCache {
    async fn generation(&self, _bundle_id: &str) -> Option<u64> {
        None
    }

    async fn get(&self, _bundle_id: &str, _generation: u64, _identity: &str) -> Option<String> {
        None
    }

    async fn put(&self, _bundle_id: &str, _generation: u64, _identity: &str, _body: &str) {}
}

type EntryKey = (String, u64, String);

#[derive(Default)]
struct MemoryState {
    generations: HashMap<String, u64>,
    entries: HashMap<EntryKey, String>,
}

// In-memory cache for tests. It also takes the rollup's side of the contract, so a test can wire a rollup to it.
#[derive(Default)]
pub struct MemoryCache {
    state: Mutex<MemoryState>,
}

#[async_trait]
impl ExportCache for MemoryCache {
    async fn generation(&self, bundle_id: &str) -> Option<u64> {
        let state = self.state.lock().ok()?;
        Some(state.generations.get(bundle_id).copied().unwrap_or_default())
    }

    async fn get(&self, bundle_id: &str, generation: u64, identity: &str) -> Option<String> {
        let state = self.state.lock().ok()?;
        let key = (bundle_id.to_owned(), generation, identity.to_owned());
        state.entries.get(&key).cloned()
    }

    async fn put(&self, bundle_id: &str, generation: u64, identity: &str, body: &str) {
        if let Ok(mut state) = self.state.lock() {
            let key = (bundle_id.to_owned(), generation, identity.to_owned());
            state.entries.insert(key, body.to_owned());
        }
    }
}

#[async_trait]
impl CostExportCache for MemoryCache {
    async fn invalidate(&self, bundle_ids: &[String]) -> Result<(), CacheError> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| CacheError("cache state is poisoned".to_owned()))?;
        for bundle_id in bundle_ids {
            *state.generations.entry(bundle_id.clone()).or_default() += 1;
        }
        Ok(())
    }
}

#[derive(Clone)]
pub struct RedisCache {
    connection: ConnectionManager,
    prefix: String,
}

impl RedisCache {
    pub fn new(connection: ConnectionManager, prefix: &str) -> Self {
        Self {
            connection,
            prefix: prefix.to_owned(),
        }
    }

    pub fn entry_key(&self, bundle_id: &str, generation: u64, identity: &str) -> String {
        format!("{}:{bundle_id}:{generation}:{}", self.prefix, digest(identity))
    }
}

#[async_trait]
impl ExportCache for RedisCache {
    async fn generation(&self, bundle_id: &str) -> Option<u64> {
        let mut connection = self.connection.clone();
        match connection.get::<_, Option<u64>>(generation_key(bundle_id)).await {
            Ok(generation) => Some(generation.unwrap_or(0)),
            Err(error) => {
                tracing::warn!(%error, "export cache unavailable");
                None
            }
        }
    }

    async fn get(&self, bundle_id: &str, generation: u64, identity: &str) -> Option<String> {
        let mut connection = self.connection.clone();
        let key = self.entry_key(bundle_id, generation, identity);
        match connection.get::<_, Option<String>>(key).await {
            Ok(body) => body,
            Err(error) => {
                tracing::warn!(%error, "export cache read failed");
                None
            }
        }
    }

    async fn put(&self, bundle_id: &str, generation: u64, identity: &str, body: &str) {
        let mut connection = self.connection.clone();
        let key = self.entry_key(bundle_id, generation, identity);
        let stored: redis::RedisResult<()> = connection.set_ex(key, body, CACHE_TTL_SECONDS).await;
        if let Err(error) = stored {
            tracing::warn!(%error, "export cache write failed");
        }
    }
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use super::*;

    fn rates(entries: &[(&str, &str)]) -> BTreeMap<NaiveDate, Decimal> {
        entries
            .iter()
            .map(|(date, rate)| {
                (
                    NaiveDate::parse_from_str(date, "%Y-%m-%d").unwrap(),
                    Decimal::from_str(rate).unwrap(),
                )
            })
            .collect()
    }

    #[test]
    fn the_fx_identity_follows_every_rate_and_the_day_it_belongs_to() {
        let base = fx_identity(&rates(&[("2026-12-11", "25000")]));
        assert_eq!(base, fx_identity(&rates(&[("2026-12-11", "25000.0000")])));
        assert_ne!(base, fx_identity(&rates(&[("2026-12-11", "25100")])));
        assert_ne!(
            base,
            fx_identity(&rates(&[("2026-12-11", "25000"), ("2026-12-12", "25000")]))
        );
        assert_ne!(base, fx_identity(&rates(&[("2026-12-12", "25000")])));
    }

    #[tokio::test]
    async fn a_rollup_invalidation_hides_the_entries_of_that_bundle_only() {
        let cache = MemoryCache::default();
        let a = cache.generation("com.a").await.unwrap();
        let b = cache.generation("com.b").await.unwrap();
        cache.put("com.a", a, "q", "body a").await;
        cache.put("com.b", b, "q", "body b").await;
        cache.invalidate(&["com.a".to_owned()]).await.unwrap();
        let next = cache.generation("com.a").await.unwrap();
        assert_ne!(a, next);
        assert_eq!(cache.get("com.a", next, "q").await, None);
        assert_eq!(cache.generation("com.b").await, Some(b));
        assert_eq!(cache.get("com.b", b, "q").await.as_deref(), Some("body b"));
    }

    #[tokio::test]
    async fn an_entry_stored_by_a_request_that_raced_the_commit_is_never_served() {
        let cache = MemoryCache::default();
        let read_before_commit = cache.generation("com.a").await.unwrap();
        cache.invalidate(&["com.a".to_owned()]).await.unwrap();
        cache.put("com.a", read_before_commit, "q", "stale").await;
        let current = cache.generation("com.a").await.unwrap();
        assert_eq!(cache.get("com.a", current, "q").await, None);
    }
}
