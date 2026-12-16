// Rollup (spec 9.1, 7.5b): keeps agg_app_hourly_spend (the source of Cost Export), agg_campaign_daily and
// agg_creative_daily in step with fact_delivery_hourly.
//
// Three things move the rollup:
//   - New or changed facts. `refresh_changed` reads the rollup watermark (the newest fact `observed_at` already rolled
//     up), recomputes only the keys of fact rows written after it, and moves the watermark. The writer stamps
//     `observed_at` only on a real change, so a repeated payload costs nothing here either.
//   - `fx.updated`: the Spend of the Reporting Date is priced again with the stored rate, then rolled up. A pass also
//     prices again the provisional rows it reads whose rate has since been stored, for a batch that committed after
//     the event was handled.
//   - `mapping.changed`: the fact rows of the Campaign take its App, then both Apps are rolled up again.
//   - `spend.revised`: the revised date is rolled up at once, without waiting for the next pass.
//   - A moved Creative link (platform media linked, re-linked, merged or split; an Ad pointed at another media): the
//     database queues it and every pass recomputes the Creatives it touched (see `relink`).
// Whatever changes an App's rollup also clears that App's Cost Export cache (see `cache`).
//
// Every transaction takes one advisory lock, so passes never interleave, and recomputes from the facts with
// diff-based writes: running anything twice leaves the same rows and the same `updated_at`.

use std::collections::BTreeSet;
use std::sync::Arc;

use chrono::{DateTime, Duration, NaiveDate, Utc};
use sqlx::types::Uuid;
use sqlx::{PgPool, Postgres, Transaction};

mod aggregates;
pub mod cache;
pub mod consumer;
mod dirty;
mod events;
mod fx;
mod mapping;
mod relink;
pub mod repair;
mod report;
pub mod runtime;
mod watermark;

pub use cache::{CostExportCache, MemoryCostExportCache, NoCostExportCache, RedisCostExportCache};
pub use consumer::EventConsumer;
pub use report::{RollupError, RollupReport, RowChanges};
pub use runtime::{RollupRuntime, RollupRuntimeConfig};

use report::Applied;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RollupConfig {
    // How far before the rollup watermark a pass reads again. A writer transaction stamps `observed_at` when it starts
    // and may commit a little later, after a pass has already moved the watermark past that stamp; reading back this
    // far picks such rows up. Recomputing a key twice changes nothing, so the overlap only costs reads.
    pub overlap: Duration,
    // Reporting Dates recomputed per transaction, so a first run over a long history never holds one huge transaction.
    pub chunk_dates: usize,
}

impl Default for RollupConfig {
    fn default() -> Self {
        Self {
            overlap: Duration::minutes(10),
            chunk_dates: 3,
        }
    }
}

pub struct Rollup {
    pool: PgPool,
    cache: Arc<dyn CostExportCache>,
    config: RollupConfig,
}

impl Rollup {
    pub fn new(pool: PgPool, cache: Arc<dyn CostExportCache>) -> Self {
        Self {
            pool,
            cache,
            config: RollupConfig::default(),
        }
    }

    pub fn with_config(mut self, config: RollupConfig) -> Self {
        self.config = RollupConfig {
            chunk_dates: config.chunk_dates.max(1),
            ..config
        };
        self
    }

    // Rolls up every fact row written since the last pass. A failed Cost Export cache clear is logged and does not fail
    // the pass: the rows are already right and the 15 minute cache TTL bounds how long an old response survives.
    pub async fn refresh_changed(&self) -> Result<RollupReport, RollupError> {
        let since = watermark::read(&self.pool)
            .await?
            .map(|rolled_up| rolled_up - self.config.overlap);
        let mut report = self.reprice_stale(since).await?;
        report.merge(self.refresh_relinked().await?);
        let days: Vec<(NaiveDate, DateTime<Utc>)> = sqlx::query_as(
            "SELECT reporting_date, max(observed_at) FROM fact_delivery_hourly \
             WHERE $1::timestamptz IS NULL OR observed_at > $1 GROUP BY reporting_date ORDER BY reporting_date",
        )
        .bind(since)
        .fetch_all(&self.pool)
        .await?;
        let Some(newest) = days.iter().map(|(_, observed_at)| *observed_at).max() else {
            return Ok(report);
        };

        for chunk in days.chunks(self.config.chunk_dates) {
            let (Some((first, _)), Some((last, _))) = (chunk.first(), chunk.last()) else {
                continue;
            };
            let mut tx = self.begin().await?;
            dirty::mark_observed(&mut tx, *first, *last, since).await?;
            let keys = dirty::derive(&mut tx).await?;
            let applied = aggregates::apply(&mut tx, keys).await?;
            tx.commit().await?;
            let changed = applied.changed_apps.clone();
            let mut chunk_report = applied.into_report(0);
            match self.clear_cache(&changed).await {
                Ok(store_ids) => chunk_report.invalidated_store_ids = store_ids,
                Err(err) => tracing::warn!(%err, "rollup could not clear the Cost Export cache"),
            }
            report.merge(chunk_report);
        }
        watermark::advance(&self.pool, newest).await?;
        Ok(report)
    }

    // Recomputes every rollup row of the Reporting Dates `from..=to` from the facts, and first makes the App of every
    // fact row agree with its Campaign. It is the repair for a rollup or a fact table that drifted, for example after a
    // mapping.changed event was lost; it does not wait for any watermark.
    pub async fn rebuild_dates(&self, from: NaiveDate, to: NaiveDate) -> Result<RollupReport, RollupError> {
        let mut report = RollupReport::default();
        let mut start = from;
        while start <= to {
            let days = i64::try_from(self.config.chunk_dates).unwrap_or(1) - 1;
            let end = (start + Duration::days(days)).min(to);
            let mut tx = self.begin().await?;
            let moved = mapping::sync_range(&mut tx, start, end).await?;
            dirty::mark_dates(&mut tx, start, end, None).await?;
            let stored = dirty::mark_rolled_up_dates(&mut tx, start, end).await?;
            let mut keys = dirty::derive(&mut tx).await?;
            keys.hours += stored.hours;
            keys.campaigns += stored.campaigns;
            keys.creatives += stored.creatives;
            let applied = aggregates::apply(&mut tx, keys).await?;
            report.merge(self.finish(tx, applied, moved, BTreeSet::new()).await?);
            start = end + Duration::days(1);
        }
        Ok(report)
    }

    // A transaction for one recompute: serialized against every other rollup transaction and equipped with the dirty
    // key tables.
    async fn begin(&self) -> Result<Transaction<'static, Postgres>, sqlx::Error> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext('rollup.delivery'), 0)")
            .execute(&mut *tx)
            .await?;
        dirty::create_tables(&mut tx).await?;
        Ok(tx)
    }

    // Commits the recompute and then clears the Cost Export cache of every App it moved plus `extra_apps`. The cache is
    // cleared after the commit, so a reader that misses the cache can only see the new rows. An error here reaches the
    // caller so an event is delivered again: the recompute is a no-op the second time and the clear is retried.
    async fn finish(
        &self,
        tx: Transaction<'static, Postgres>,
        applied: Applied,
        facts_updated: u64,
        mut extra_apps: BTreeSet<Uuid>,
    ) -> Result<RollupReport, RollupError> {
        tx.commit().await?;
        extra_apps.extend(applied.changed_apps.iter().copied());
        let mut report = applied.into_report(facts_updated);
        report.invalidated_store_ids = self.clear_cache(&extra_apps).await?;
        Ok(report)
    }

    async fn clear_cache(&self, apps: &BTreeSet<Uuid>) -> Result<BTreeSet<String>, RollupError> {
        if apps.is_empty() {
            return Ok(BTreeSet::new());
        }
        let ids: Vec<Uuid> = apps.iter().copied().collect();
        let store_ids: Vec<String> = sqlx::query_scalar("SELECT DISTINCT store_id FROM apps WHERE id = ANY($1)")
            .bind(&ids)
            .fetch_all(&self.pool)
            .await?;
        self.cache.invalidate(&store_ids).await?;
        Ok(store_ids.into_iter().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The runtime is spawned on a multi-threaded executor, so every future it awaits has to be Send.
    fn is_send<T: Send>(_: &T) {}

    #[allow(dead_code)]
    async fn the_public_futures_are_send(rollup: &Rollup, consumer: &EventConsumer, runtime: &RollupRuntime) {
        let (_, shutdown) = tokio::sync::watch::channel(false);
        is_send(&rollup.refresh_changed());
        is_send(&rollup.rebuild_dates(NaiveDate::MIN, NaiveDate::MAX));
        is_send(&consumer.tick());
        is_send(&consumer.run(shutdown.clone()));
        is_send(&runtime.run(shutdown));
    }
}
