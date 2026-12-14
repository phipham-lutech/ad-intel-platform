use std::fmt;

// Same floor as METRICS_TOKEN, so one shared secret length rule holds for every service.
pub const MIN_INTERNAL_TOKEN_LEN: usize = 16;
pub const DEFAULT_MAX_CONNECTIONS: u32 = 10;
pub const DEFAULT_ACQUIRE_TIMEOUT_MS: u64 = 5_000;
pub const DEFAULT_STATEMENT_TIMEOUT_MS: u64 = 8_000;
// COHORT_MAX_WINDOW_DAYS, read the same way as the Evaluation job reads it: the lookback its cumulative Gate inputs
// (G1-G3) cover, so the observed values shown next to a stored Gate are measured over the same days.
pub const DEFAULT_LOOKBACK_DAYS: u32 = 60;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConfigError {
    TokenTooShort,
    InvalidNumber(&'static str),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TokenTooShort => write!(
                f,
                "DATA_CORE_INTERNAL_TOKEN must be at least {MIN_INTERNAL_TOKEN_LEN} characters"
            ),
            Self::InvalidNumber(name) => write!(f, "{name} must be a positive whole number"),
        }
    }
}

impl std::error::Error for ConfigError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AnalyticsConfig {
    pub database_url: String,
    pub token: String,
    pub max_connections: u32,
    pub acquire_timeout_ms: u64,
    pub statement_timeout_ms: u64,
    pub lookback_days: u32,
}

impl AnalyticsConfig {
    // Disabled when the internal analytics HTTP cannot run: without a token it would be open to the network, without a
    // database it has nothing to read. The caller says so in the log and leaves the routes unmounted.
    pub fn from_lookup<F>(lookup: F) -> Result<Availability, ConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let present = |name: &str| lookup(name).filter(|value| !value.is_empty());
        let Some(token) = present("DATA_CORE_INTERNAL_TOKEN") else {
            return Ok(Availability::Disabled(Missing::Token));
        };
        if token.chars().count() < MIN_INTERNAL_TOKEN_LEN {
            return Err(ConfigError::TokenTooShort);
        }
        let Some(database_url) = present("DATABASE_URL") else {
            return Ok(Availability::Disabled(Missing::DatabaseUrl));
        };
        let number = |name: &'static str, fallback: u64| -> Result<u64, ConfigError> {
            match present(name) {
                None => Ok(fallback),
                Some(raw) => raw
                    .parse::<u64>()
                    .ok()
                    .filter(|parsed| *parsed > 0)
                    .ok_or(ConfigError::InvalidNumber(name)),
            }
        };
        let max_connections = number("DATA_CORE_DB_MAX_CONNECTIONS", u64::from(DEFAULT_MAX_CONNECTIONS))?;
        let lookback_days = number("COHORT_MAX_WINDOW_DAYS", u64::from(DEFAULT_LOOKBACK_DAYS))?;
        Ok(Availability::Ready(Self {
            database_url,
            token,
            max_connections: u32::try_from(max_connections)
                .map_err(|_| ConfigError::InvalidNumber("DATA_CORE_DB_MAX_CONNECTIONS"))?,
            acquire_timeout_ms: number("DATA_CORE_DB_ACQUIRE_TIMEOUT_MS", DEFAULT_ACQUIRE_TIMEOUT_MS)?,
            statement_timeout_ms: number("DATA_CORE_DB_STATEMENT_TIMEOUT_MS", DEFAULT_STATEMENT_TIMEOUT_MS)?,
            lookback_days: u32::try_from(lookback_days)
                .map_err(|_| ConfigError::InvalidNumber("COHORT_MAX_WINDOW_DAYS"))?,
        }))
    }

    pub fn from_env() -> Result<Availability, ConfigError> {
        Self::from_lookup(|name| std::env::var(name).ok())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Availability {
    Ready(AnalyticsConfig),
    Disabled(Missing),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Missing {
    Token,
    DatabaseUrl,
}

impl fmt::Display for Missing {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Token => write!(f, "DATA_CORE_INTERNAL_TOKEN is not set"),
            Self::DatabaseUrl => write!(f, "DATABASE_URL is not set"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lookup<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| {
            pairs
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        }
    }

    const TOKEN: &str = "internal-token-value";

    fn ready(lookup: impl Fn(&str) -> Option<String>) -> AnalyticsConfig {
        match AnalyticsConfig::from_lookup(lookup) {
            Ok(Availability::Ready(config)) => config,
            other => panic!("expected a ready config, got {other:?}"),
        }
    }

    #[test]
    fn needs_a_token_and_a_database() {
        let none = AnalyticsConfig::from_lookup(lookup(&[]));
        assert_eq!(none, Ok(Availability::Disabled(Missing::Token)));
        let no_database = AnalyticsConfig::from_lookup(lookup(&[("DATA_CORE_INTERNAL_TOKEN", TOKEN)]));
        assert_eq!(no_database, Ok(Availability::Disabled(Missing::DatabaseUrl)));
    }

    #[test]
    fn a_short_token_is_a_startup_error_not_a_silent_skip() {
        let short = AnalyticsConfig::from_lookup(lookup(&[("DATA_CORE_INTERNAL_TOKEN", "short")]));
        assert_eq!(short, Err(ConfigError::TokenTooShort));
    }

    #[test]
    fn reads_the_pool_settings_with_defaults() {
        let config = ready(lookup(&[
            ("DATA_CORE_INTERNAL_TOKEN", TOKEN),
            ("DATABASE_URL", "postgres://db/adintel"),
        ]));
        assert_eq!(config.max_connections, DEFAULT_MAX_CONNECTIONS);
        assert_eq!(config.statement_timeout_ms, DEFAULT_STATEMENT_TIMEOUT_MS);
        assert_eq!(config.lookback_days, DEFAULT_LOOKBACK_DAYS);
        let custom = ready(lookup(&[
            ("DATA_CORE_INTERNAL_TOKEN", TOKEN),
            ("DATABASE_URL", "postgres://db/adintel"),
            ("DATA_CORE_DB_MAX_CONNECTIONS", "4"),
            ("COHORT_MAX_WINDOW_DAYS", "90"),
        ]));
        assert_eq!((custom.max_connections, custom.lookback_days), (4, 90));
        let bad = AnalyticsConfig::from_lookup(lookup(&[
            ("DATA_CORE_INTERNAL_TOKEN", TOKEN),
            ("DATABASE_URL", "postgres://db/adintel"),
            ("DATA_CORE_DB_MAX_CONNECTIONS", "zero"),
        ]));
        assert_eq!(bad, Err(ConfigError::InvalidNumber("DATA_CORE_DB_MAX_CONNECTIONS")));
    }
}
