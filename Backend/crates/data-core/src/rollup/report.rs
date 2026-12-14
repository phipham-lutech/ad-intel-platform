use std::collections::BTreeSet;
use std::fmt;

use sqlx::types::Uuid;

use super::cache::CacheError;

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct RowChanges {
    // Rollup rows inserted or changed. A row that already held the recomputed values is not counted.
    pub written: u64,
    // Rollup rows deleted because no fact row feeds them any more.
    pub removed: u64,
}

impl RowChanges {
    pub fn total(self) -> u64 {
        self.written + self.removed
    }

    pub(super) fn add(&mut self, other: Self) {
        self.written += other.written;
        self.removed += other.removed;
    }
}

// What one rollup operation did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct RollupReport {
    // Fact rows an FX or mapping recompute changed.
    pub facts_updated: u64,
    pub app_hourly: RowChanges,
    pub campaign_daily: RowChanges,
    pub creative_daily: RowChanges,
    // Store IDs whose Cost Export cache was cleared.
    pub invalidated_store_ids: BTreeSet<String>,
}

impl RollupReport {
    pub fn rows_changed(&self) -> u64 {
        self.app_hourly.total() + self.campaign_daily.total() + self.creative_daily.total()
    }

    pub(super) fn merge(&mut self, other: Self) {
        self.facts_updated += other.facts_updated;
        self.app_hourly.add(other.app_hourly);
        self.campaign_daily.add(other.campaign_daily);
        self.creative_daily.add(other.creative_daily);
        self.invalidated_store_ids.extend(other.invalidated_store_ids);
    }
}

// What one pass over the dirty keys changed in the three rollup tables, and the Apps whose Cost Export numbers moved.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct Applied {
    pub app_hourly: RowChanges,
    pub campaign_daily: RowChanges,
    pub creative_daily: RowChanges,
    pub changed_apps: BTreeSet<Uuid>,
}

impl Applied {
    pub(super) fn into_report(self, facts_updated: u64) -> RollupReport {
        RollupReport {
            facts_updated,
            app_hourly: self.app_hourly,
            campaign_daily: self.campaign_daily,
            creative_daily: self.creative_daily,
            invalidated_store_ids: BTreeSet::new(),
        }
    }
}

#[derive(Debug)]
pub enum RollupError {
    Database(sqlx::Error),
    Cache(CacheError),
    // The FX Rate store could not be read.
    Fx(String),
    // An event carried a value the database cannot take (a contract-valid string that is no UUID or date).
    Invalid(String),
}

impl fmt::Display for RollupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(err) => write!(f, "rollup database error: {err}"),
            Self::Cache(err) => err.fmt(f),
            Self::Fx(detail) => write!(f, "rollup could not read FX Rates: {detail}"),
            Self::Invalid(detail) => write!(f, "rollup got an invalid value: {detail}"),
        }
    }
}

impl std::error::Error for RollupError {}

impl From<sqlx::Error> for RollupError {
    fn from(err: sqlx::Error) -> Self {
        Self::Database(err)
    }
}

impl From<CacheError> for RollupError {
    fn from(err: CacheError) -> Self {
        Self::Cache(err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merging_adds_every_counter_and_unions_the_store_ids() {
        let mut total = RollupReport {
            facts_updated: 2,
            app_hourly: RowChanges { written: 1, removed: 1 },
            invalidated_store_ids: BTreeSet::from(["com.a".to_owned()]),
            ..RollupReport::default()
        };
        total.merge(RollupReport {
            facts_updated: 3,
            app_hourly: RowChanges { written: 4, removed: 0 },
            campaign_daily: RowChanges { written: 5, removed: 6 },
            creative_daily: RowChanges { written: 7, removed: 8 },
            invalidated_store_ids: BTreeSet::from(["com.a".to_owned(), "com.b".to_owned()]),
        });
        assert_eq!(total.facts_updated, 5);
        assert_eq!(total.app_hourly, RowChanges { written: 5, removed: 1 });
        assert_eq!(total.rows_changed(), 6 + 11 + 15);
        assert_eq!(total.invalidated_store_ids.len(), 2);
    }
}
