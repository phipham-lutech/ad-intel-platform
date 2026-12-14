use std::env;
use std::fmt;
use std::net::SocketAddr;

pub const DEFAULT_HTTP_ADDR: &str = "0.0.0.0:8081";
// Same floor as the api and workers env schemas, so one METRICS_TOKEN is valid for every service or for none.
pub const MIN_METRICS_TOKEN_LEN: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Consumer,
    Http,
    All,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConfigError {
    InvalidRole(String),
    UnknownArgument(String),
    InvalidAddr(String),
    MetricsTokenTooShort,
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidRole(value) => write!(f, "invalid role '{value}', expected consumer, http or all"),
            Self::UnknownArgument(value) => write!(f, "unknown argument '{value}'"),
            Self::InvalidAddr(value) => write!(f, "invalid http address '{value}'"),
            Self::MetricsTokenTooShort => {
                write!(f, "METRICS_TOKEN must be at least {MIN_METRICS_TOKEN_LEN} characters")
            }
        }
    }
}

impl std::error::Error for ConfigError {}

impl Role {
    pub fn parse(value: &str) -> Result<Self, ConfigError> {
        match value {
            "consumer" => Ok(Self::Consumer),
            "http" => Ok(Self::Http),
            "all" => Ok(Self::All),
            other => Err(ConfigError::InvalidRole(other.to_owned())),
        }
    }

    pub fn from_args<S: AsRef<str>>(args: impl IntoIterator<Item = S>) -> Result<Self, ConfigError> {
        let mut role = Self::All;
        for arg in args {
            let arg = arg.as_ref();
            match arg.strip_prefix("--role=") {
                Some(value) => role = Self::parse(value)?,
                None => return Err(ConfigError::UnknownArgument(arg.to_owned())),
            }
        }
        Ok(role)
    }

    pub fn serves_http(self) -> bool {
        matches!(self, Self::Http | Self::All)
    }

    pub fn runs_consumer(self) -> bool {
        matches!(self, Self::Consumer | Self::All)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub http_addr: SocketAddr,
    pub metrics_token: Option<String>,
}

impl Config {
    pub fn from_lookup<F>(lookup: F) -> Result<Self, ConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let raw = lookup("DATA_CORE_HTTP_ADDR").unwrap_or_else(|| DEFAULT_HTTP_ADDR.to_owned());
        let http_addr = raw.parse().map_err(|_| ConfigError::InvalidAddr(raw))?;
        let metrics_token = lookup("METRICS_TOKEN").filter(|token| !token.is_empty());
        if metrics_token
            .as_ref()
            .is_some_and(|token| token.chars().count() < MIN_METRICS_TOKEN_LEN)
        {
            return Err(ConfigError::MetricsTokenTooShort);
        }
        Ok(Self {
            http_addr,
            metrics_token,
        })
    }

    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_lookup(|key| env::var(key).ok())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_role_flag() {
        assert_eq!(Role::from_args(["--role=http"]).unwrap(), Role::Http);
        assert_eq!(Role::from_args(["--role=consumer"]).unwrap(), Role::Consumer);
        assert_eq!(Role::from_args(["--role=all"]).unwrap(), Role::All);
        assert!(Role::from_args(["--role=bogus"]).is_err());
        assert_eq!(Role::from_args::<&str>([]).unwrap(), Role::All);
    }

    #[test]
    fn rejects_unknown_arguments() {
        assert_eq!(
            Role::from_args(["--verbose"]),
            Err(ConfigError::UnknownArgument("--verbose".to_owned()))
        );
    }

    #[test]
    fn role_capabilities() {
        assert!(Role::Http.serves_http() && !Role::Http.runs_consumer());
        assert!(!Role::Consumer.serves_http() && Role::Consumer.runs_consumer());
        assert!(Role::All.serves_http() && Role::All.runs_consumer());
    }

    #[test]
    fn config_uses_default_and_override() {
        let default = Config::from_lookup(|_| None).unwrap();
        assert_eq!(default.http_addr, DEFAULT_HTTP_ADDR.parse().unwrap());
        let addr = |value: &'static str| move |key: &str| (key == "DATA_CORE_HTTP_ADDR").then(|| value.to_owned());
        let custom = Config::from_lookup(addr("127.0.0.1:9000")).unwrap();
        assert_eq!(custom.http_addr.port(), 9000);
        assert!(Config::from_lookup(addr("nope")).is_err());
    }

    #[test]
    fn config_reads_an_optional_metrics_token() {
        assert_eq!(Config::from_lookup(|_| None).unwrap().metrics_token, None);
        let lookup = |key: &str| (key == "METRICS_TOKEN").then(|| "scrape-token-value".to_owned());
        assert_eq!(
            Config::from_lookup(lookup).unwrap().metrics_token.as_deref(),
            Some("scrape-token-value")
        );
    }

    #[test]
    fn rejects_a_metrics_token_shorter_than_api_and_workers_accept() {
        let lookup = |key: &str| (key == "METRICS_TOKEN").then(|| "short".to_owned());
        assert_eq!(Config::from_lookup(lookup), Err(ConfigError::MetricsTokenTooShort));
        let blank = |key: &str| (key == "METRICS_TOKEN").then(String::new);
        assert_eq!(Config::from_lookup(blank).unwrap().metrics_token, None);
    }
}
