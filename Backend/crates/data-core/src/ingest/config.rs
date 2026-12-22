use std::fmt;
use std::time::Duration;

pub const DEFAULT_STREAM: &str = "ingest.raw";
pub const DEFAULT_GROUP: &str = "data-core";
pub const DEFAULT_DEAD_LETTER_STREAM: &str = "ingest.raw.dead";
pub const DEFAULT_R2_REGION: &str = "us-east-1";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IngestConfigError {
    Missing(&'static str),
    Invalid { name: &'static str, value: String },
}

impl fmt::Display for IngestConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing(name) => write!(f, "environment variable {name} is required for the consumer role"),
            Self::Invalid { name, value } => write!(f, "environment variable {name} has an invalid value '{value}'"),
        }
    }
}

impl std::error::Error for IngestConfigError {}

#[derive(Clone, PartialEq, Eq)]
pub struct R2Config {
    pub endpoint: String,
    pub region: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    pub bucket: String,
}

impl fmt::Debug for R2Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("R2Config")
            .field("endpoint", &self.endpoint)
            .field("region", &self.region)
            .field("bucket", &self.bucket)
            .field("access_key_id", &"<redacted>")
            .field("secret_access_key", &"<redacted>")
            .finish()
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct IngestConfig {
    pub database_url: String,
    pub redis_url: String,
    pub r2: R2Config,
    pub stream: String,
    pub group: String,
    pub dead_letter_stream: String,
    pub consumer_name: String,
    pub batch_size: usize,
    pub concurrency: usize,
    pub block: Duration,
    pub claim_min_idle: Duration,
    pub max_deliveries: u32,
    pub max_transient: u32,
    pub message_timeout: Duration,
    pub max_payload_bytes: usize,
}

impl fmt::Debug for IngestConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("IngestConfig")
            .field("redis_url", &"<redacted>")
            .field("database_url", &"<redacted>")
            .field("r2", &self.r2)
            .field("stream", &self.stream)
            .field("group", &self.group)
            .field("dead_letter_stream", &self.dead_letter_stream)
            .field("consumer_name", &self.consumer_name)
            .field("batch_size", &self.batch_size)
            .field("concurrency", &self.concurrency)
            .field("block", &self.block)
            .field("claim_min_idle", &self.claim_min_idle)
            .field("max_deliveries", &self.max_deliveries)
            .field("max_transient", &self.max_transient)
            .field("message_timeout", &self.message_timeout)
            .field("max_payload_bytes", &self.max_payload_bytes)
            .finish()
    }
}

impl IngestConfig {
    pub fn from_lookup<F>(lookup: F) -> Result<Self, IngestConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let required = |name: &'static str| {
            lookup(name)
                .filter(|value| !value.is_empty())
                .ok_or(IngestConfigError::Missing(name))
        };
        let text = |name: &'static str, default: &str| {
            lookup(name)
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| default.to_owned())
        };
        let number = |name: &'static str, default: u64, min: u64| -> Result<u64, IngestConfigError> {
            match lookup(name).filter(|value| !value.is_empty()) {
                None => Ok(default),
                Some(value) => match value.parse::<u64>() {
                    Ok(parsed) if parsed >= min => Ok(parsed),
                    _ => Err(IngestConfigError::Invalid { name, value }),
                },
            }
        };
        Ok(Self {
            database_url: required("DATABASE_URL")?,
            redis_url: required("REDIS_URL")?,
            r2: R2Config {
                endpoint: required("R2_ENDPOINT")?,
                region: text("R2_REGION", DEFAULT_R2_REGION),
                access_key_id: required("R2_ACCESS_KEY_ID")?,
                secret_access_key: required("R2_SECRET_ACCESS_KEY")?,
                bucket: required("R2_BUCKET_RAW")?,
            },
            stream: text("INGEST_STREAM", DEFAULT_STREAM),
            group: text("INGEST_GROUP", DEFAULT_GROUP),
            dead_letter_stream: text("INGEST_DEAD_LETTER_STREAM", DEFAULT_DEAD_LETTER_STREAM),
            consumer_name: text("INGEST_CONSUMER_NAME", &format!("data-core-{}", std::process::id())),
            batch_size: number("INGEST_BATCH_SIZE", 64, 1)? as usize,
            concurrency: number("INGEST_CONCURRENCY", 16, 1)?.min(256) as usize,
            block: Duration::from_millis(number("INGEST_BLOCK_MS", 2_000, 1)?),
            claim_min_idle: Duration::from_millis(number("INGEST_CLAIM_IDLE_MS", 30_000, 1)?),
            max_deliveries: number("INGEST_MAX_DELIVERIES", 10, 1)?.min(u64::from(u32::MAX)) as u32,
            max_transient: number("INGEST_MAX_TRANSIENT", 200, 1)?.min(u64::from(u32::MAX)) as u32,
            message_timeout: Duration::from_secs(number("INGEST_MESSAGE_TIMEOUT_SECS", 60, 1)?),
            max_payload_bytes: number("INGEST_MAX_PAYLOAD_MB", 64, 1)? as usize * 1024 * 1024,
        })
    }

    pub fn from_env() -> Result<Self, IngestConfigError> {
        Self::from_lookup(|key| std::env::var(key).ok())
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn base() -> HashMap<&'static str, &'static str> {
        HashMap::from([
            ("DATABASE_URL", "postgres://u:p@localhost/db"),
            ("REDIS_URL", "redis://localhost:6379"),
            ("R2_ENDPOINT", "http://localhost:4566"),
            ("R2_ACCESS_KEY_ID", "AKIA-sample-id"),
            ("R2_SECRET_ACCESS_KEY", "sample-secret-value"),
            ("R2_BUCKET_RAW", "raw"),
        ])
    }

    fn load(values: &HashMap<&'static str, &'static str>) -> Result<IngestConfig, IngestConfigError> {
        IngestConfig::from_lookup(|name| values.get(name).map(|value| (*value).to_owned()))
    }

    #[test]
    fn defaults_follow_the_stream_contract() {
        let config = load(&base()).unwrap();
        assert_eq!(config.stream, "ingest.raw");
        assert_eq!(config.group, "data-core");
        assert_eq!(config.dead_letter_stream, "ingest.raw.dead");
        assert_eq!(config.r2.region, "us-east-1");
        assert_eq!((config.batch_size, config.concurrency), (64, 16));
        assert_eq!(config.max_deliveries, 10);
        assert_eq!(config.max_payload_bytes, 64 * 1024 * 1024);
    }

    #[test]
    fn every_required_variable_is_named_when_missing() {
        for name in [
            "DATABASE_URL",
            "REDIS_URL",
            "R2_ENDPOINT",
            "R2_ACCESS_KEY_ID",
            "R2_SECRET_ACCESS_KEY",
            "R2_BUCKET_RAW",
        ] {
            let mut values = base();
            values.remove(name);
            assert_eq!(load(&values), Err(IngestConfigError::Missing(name)));
        }
    }

    #[test]
    fn overrides_are_parsed_and_bad_numbers_are_rejected() {
        let mut values = base();
        values.insert("INGEST_BATCH_SIZE", "50");
        values.insert("INGEST_MAX_DELIVERIES", "3");
        values.insert("INGEST_CONCURRENCY", "32");
        let config = load(&values).unwrap();
        assert_eq!(
            (config.batch_size, config.max_deliveries, config.concurrency),
            (50, 3, 32)
        );
        values.insert("INGEST_CONCURRENCY", "0");
        assert!(matches!(
            load(&values),
            Err(IngestConfigError::Invalid {
                name: "INGEST_CONCURRENCY",
                ..
            })
        ));
        values.insert("INGEST_CONCURRENCY", "16");
        values.insert("INGEST_BATCH_SIZE", "0");
        assert!(matches!(
            load(&values),
            Err(IngestConfigError::Invalid {
                name: "INGEST_BATCH_SIZE",
                ..
            })
        ));
        values.insert("INGEST_BATCH_SIZE", "ten");
        assert!(matches!(load(&values), Err(IngestConfigError::Invalid { .. })));
    }

    #[test]
    fn debug_output_hides_secrets() {
        let text = format!("{:?}", load(&base()).unwrap());
        for hidden in ["sample-secret-value", "AKIA-sample-id", "u:p@", "redis://localhost"] {
            assert!(!text.contains(hidden), "{hidden} leaked into {text}");
        }
    }
}
