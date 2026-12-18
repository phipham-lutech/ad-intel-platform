// The periodic Data Health sweep: resolves the alerts whose cause has been fixed and opens the Unmapped alerts of
// Campaigns that lost their App, so Data Health does not keep showing problems an admin already solved. The writers
// open alerts as they see the problem; only this sweep closes them. Each detector runs as its own statement, so a
// writer that opens an alert at the same moment waits on a row lock for at most one statement.

use std::fmt;
use std::time::Duration;

use sqlx::PgPool;
use sqlx::postgres::PgPoolOptions;
use tokio::sync::watch;
use tokio::time::MissedTickBehavior;

use super::{orphan, unmapped};

pub const DEFAULT_INTERVAL: Duration = Duration::from_secs(900);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SweepConfigError {
    Missing(&'static str),
    Invalid { name: &'static str, value: String },
}

impl fmt::Display for SweepConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing(name) => write!(f, "environment variable {name} is required for the Data Health sweep"),
            Self::Invalid { name, value } => write!(f, "environment variable {name} has an invalid value '{value}'"),
        }
    }
}

impl std::error::Error for SweepConfigError {}

#[derive(Clone, PartialEq, Eq)]
pub struct SweepConfig {
    pub database_url: String,
    pub interval: Duration,
}

impl fmt::Debug for SweepConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SweepConfig")
            .field("database_url", &"<redacted>")
            .field("interval", &self.interval)
            .finish()
    }
}

impl SweepConfig {
    pub fn from_lookup<F>(lookup: F) -> Result<Self, SweepConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let database_url = lookup("DATABASE_URL")
            .filter(|value| !value.is_empty())
            .ok_or(SweepConfigError::Missing("DATABASE_URL"))?;
        let name = "DATA_HEALTH_SWEEP_SECONDS";
        let interval = match lookup(name).filter(|value| !value.is_empty()) {
            None => DEFAULT_INTERVAL,
            Some(value) => match value.parse::<u64>() {
                Ok(seconds) if seconds >= 1 => Duration::from_secs(seconds),
                _ => return Err(SweepConfigError::Invalid { name, value }),
            },
        };
        Ok(Self { database_url, interval })
    }

    pub fn from_env() -> Result<Self, SweepConfigError> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct SweepReport {
    pub unmapped_opened: u64,
    pub unmapped_resolved: u64,
    pub orphan_resolved: u64,
}

pub async fn sweep_once(pool: &PgPool) -> Result<SweepReport, sqlx::Error> {
    let mut conn = pool.acquire().await?;
    let unmapped = unmapped::sweep(&mut conn).await?;
    let orphan_resolved = orphan::resolve_matched(&mut conn).await?;
    Ok(SweepReport {
        unmapped_opened: unmapped.opened,
        unmapped_resolved: unmapped.resolved,
        orphan_resolved,
    })
}

// Runs the sweep at start and then every interval until `shutdown` turns true. Without DATABASE_URL the sweep is left
// off and says so. The pool connects lazily: a Postgres that is down fails that one sweep, the next one tries again.
pub async fn run_data_health_sweep(mut shutdown: watch::Receiver<bool>) {
    let config = match SweepConfig::from_env() {
        Ok(config) => config,
        Err(error) => {
            tracing::warn!(%error, "Data Health sweep is off");
            return;
        }
    };
    let pool = match PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(Duration::from_secs(10))
        .connect_lazy(&config.database_url)
    {
        Ok(pool) => pool,
        Err(error) => {
            tracing::error!(%error, "Data Health sweep is off: DATABASE_URL cannot be parsed");
            return;
        }
    };
    tracing::info!(interval = ?config.interval, "Data Health sweep started");
    let mut ticks = tokio::time::interval(config.interval);
    ticks.set_missed_tick_behavior(MissedTickBehavior::Delay);
    while !*shutdown.borrow() {
        tokio::select! {
            _ = ticks.tick() => match sweep_once(&pool).await {
                Ok(report) => tracing::info!(
                    unmapped_opened = report.unmapped_opened,
                    unmapped_resolved = report.unmapped_resolved,
                    orphan_resolved = report.orphan_resolved,
                    "Data Health sweep done"
                ),
                Err(error) => tracing::error!(%error, "Data Health sweep failed, the next one tries again"),
            },
            changed = shutdown.changed() => {
                if changed.is_err() {
                    break;
                }
            }
        }
    }
    pool.close().await;
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn load(values: &[(&'static str, &'static str)]) -> Result<SweepConfig, SweepConfigError> {
        let values: HashMap<_, _> = values.iter().copied().collect();
        SweepConfig::from_lookup(|name| values.get(name).map(|value| (*value).to_owned()))
    }

    #[test]
    fn the_interval_defaults_to_fifteen_minutes_and_can_be_overridden() {
        let url = ("DATABASE_URL", "postgres://u:p@localhost/db");
        assert_eq!(load(&[url]).unwrap().interval, DEFAULT_INTERVAL);
        assert_eq!(
            load(&[url, ("DATA_HEALTH_SWEEP_SECONDS", "60")]).unwrap().interval,
            Duration::from_secs(60)
        );
    }

    #[test]
    fn a_missing_database_or_a_zero_interval_is_rejected() {
        assert_eq!(load(&[]), Err(SweepConfigError::Missing("DATABASE_URL")));
        assert_eq!(
            load(&[
                ("DATABASE_URL", "postgres://u:p@localhost/db"),
                ("DATA_HEALTH_SWEEP_SECONDS", "0")
            ]),
            Err(SweepConfigError::Invalid {
                name: "DATA_HEALTH_SWEEP_SECONDS",
                value: "0".to_owned()
            })
        );
    }

    #[test]
    fn the_debug_output_hides_the_database_url() {
        let config = load(&[("DATABASE_URL", "postgres://u:secret@localhost/db")]).unwrap();
        assert!(!format!("{config:?}").contains("secret"));
    }
}
