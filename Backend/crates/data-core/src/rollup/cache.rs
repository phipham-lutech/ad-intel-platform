// Cost Export cache invalidation (FR-EXP-01, spec 7.5b). The Cost Export endpoint caches a response for 15 minutes per
// request; the rollup clears everything cached for an App the moment its numbers change.
//
// The cache is cleared by generation, not by deleting keys: every bundle id has a counter at
// `cost_export:gen:<bundle>`.
// A reader reads the counter (0 when the key is missing), puts it into the key of the response it stores, and so can
// never be served an entry that was stored before a change. Bumping the counter is one atomic command, needs no SCAN,
// and a reader that raced the change writes under a generation nobody reads any more; its entry expires by TTL.
// The counter keeps a day-long TTL, far above the 15 minute TTL of an entry, so a counter that expires and restarts
// can never hit an entry that is still alive.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::Mutex;

use async_trait::async_trait;
use redis::aio::ConnectionManager;

pub const GENERATION_PREFIX: &str = "cost_export:gen:";
const GENERATION_TTL_SECONDS: u64 = 24 * 60 * 60;

// Redis key of the generation counter of one bundle id (the `app_id` of the Cost Export request).
pub fn generation_key(bundle_id: &str) -> String {
    format!("{GENERATION_PREFIX}{bundle_id}")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CacheError(pub String);

impl fmt::Display for CacheError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "cost export cache failed: {}", self.0)
    }
}

impl std::error::Error for CacheError {}

#[async_trait]
pub trait CostExportCache: Send + Sync {
    // Makes every response cached for these bundle ids unreadable.
    async fn invalidate(&self, bundle_ids: &[String]) -> Result<(), CacheError>;
}

pub struct RedisCostExportCache {
    connection: ConnectionManager,
}

impl RedisCostExportCache {
    pub async fn connect(url: &str) -> Result<Self, CacheError> {
        let client = redis::Client::open(url).map_err(|err| CacheError(err.to_string()))?;
        let connection = client
            .get_connection_manager()
            .await
            .map_err(|err| CacheError(err.to_string()))?;
        Ok(Self { connection })
    }
}

#[async_trait]
impl CostExportCache for RedisCostExportCache {
    async fn invalidate(&self, bundle_ids: &[String]) -> Result<(), CacheError> {
        if bundle_ids.is_empty() {
            return Ok(());
        }
        let mut pipeline = redis::pipe();
        pipeline.atomic();
        for bundle_id in bundle_ids {
            let key = generation_key(bundle_id);
            pipeline.cmd("INCR").arg(&key).ignore();
            pipeline.cmd("EXPIRE").arg(&key).arg(GENERATION_TTL_SECONDS).ignore();
        }
        let mut connection = self.connection.clone();
        pipeline
            .query_async::<()>(&mut connection)
            .await
            .map_err(|err| CacheError(err.to_string()))
    }
}

// Does nothing, for a process that runs without Redis.
pub struct NoCostExportCache;

#[async_trait]
impl CostExportCache for NoCostExportCache {
    async fn invalidate(&self, _bundle_ids: &[String]) -> Result<(), CacheError> {
        Ok(())
    }
}

// Keeps the generations in memory, for tests. `set_failing(true)` makes every invalidation fail.
#[derive(Default)]
pub struct MemoryCostExportCache {
    state: Mutex<MemoryState>,
}

#[derive(Default)]
struct MemoryState {
    generations: BTreeMap<String, u64>,
    calls: usize,
    failing: bool,
}

impl MemoryCostExportCache {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_failing(&self, failing: bool) {
        if let Ok(mut state) = self.state.lock() {
            state.failing = failing;
        }
    }

    pub fn generation(&self, bundle_id: &str) -> u64 {
        self.state
            .lock()
            .map(|state| state.generations.get(bundle_id).copied().unwrap_or_default())
            .unwrap_or_default()
    }

    // How many times `invalidate` succeeded with at least one bundle id.
    pub fn calls(&self) -> usize {
        self.state.lock().map(|state| state.calls).unwrap_or_default()
    }
}

#[async_trait]
impl CostExportCache for MemoryCostExportCache {
    async fn invalidate(&self, bundle_ids: &[String]) -> Result<(), CacheError> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| CacheError("cache state is poisoned".to_owned()))?;
        if state.failing {
            return Err(CacheError("the cache is down".to_owned()));
        }
        if bundle_ids.is_empty() {
            return Ok(());
        }
        state.calls += 1;
        for bundle_id in bundle_ids {
            *state.generations.entry(bundle_id.clone()).or_default() += 1;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_generation_key_is_namespaced_by_bundle_id() {
        assert_eq!(
            generation_key("com.example.puzzle"),
            "cost_export:gen:com.example.puzzle"
        );
    }

    #[tokio::test]
    async fn each_invalidation_moves_the_generation_of_the_named_bundles_only() {
        let cache = MemoryCostExportCache::new();
        cache
            .invalidate(&["com.a".to_owned(), "com.b".to_owned()])
            .await
            .unwrap();
        cache.invalidate(&["com.a".to_owned()]).await.unwrap();
        assert_eq!((cache.generation("com.a"), cache.generation("com.b")), (2, 1));
        assert_eq!(cache.generation("com.c"), 0);
        assert_eq!(cache.calls(), 2);
    }

    #[tokio::test]
    async fn an_empty_invalidation_is_not_counted_and_a_failing_cache_reports_it() {
        let cache = MemoryCostExportCache::new();
        cache.invalidate(&[]).await.unwrap();
        assert_eq!(cache.calls(), 0);
        cache.set_failing(true);
        assert!(cache.invalidate(&["com.a".to_owned()]).await.is_err());
        assert_eq!(cache.generation("com.a"), 0);
    }
}
