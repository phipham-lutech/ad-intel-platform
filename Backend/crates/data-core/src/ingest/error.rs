use std::fmt;

use serde::Serialize;

pub mod reason {
    pub const MALFORMED_MESSAGE: &str = "malformed_message";
    pub const R2_KEY_MISMATCH: &str = "r2_key_mismatch";
    pub const OBJECT_MISSING: &str = "object_missing";
    pub const PAYLOAD_TOO_LARGE: &str = "payload_too_large";
    pub const CORRUPT_PAYLOAD: &str = "corrupt_payload";
    pub const SHA256_MISMATCH: &str = "sha256_mismatch";
    pub const UNKNOWN_AD_ACCOUNT: &str = "unknown_ad_account";
    pub const UNKNOWN_TIMEZONE: &str = "unknown_timezone";
    pub const NO_NORMALIZER: &str = "no_normalizer";
    pub const NORMALIZER_FAILED: &str = "normalizer_failed";
    pub const NORMALIZER_PANICKED: &str = "normalizer_panicked";
    pub const VALIDATION_FAILED: &str = "validation_failed";
    pub const TIME_MAPPING_FAILED: &str = "time_mapping_failed";
    pub const SINK_REJECTED: &str = "sink_rejected";
    pub const MAX_DELIVERIES_EXCEEDED: &str = "max_deliveries_exceeded";
    pub const TRANSIENT_RETRIES_EXCEEDED: &str = "transient_retries_exceeded";
}

pub const MAX_REPORTED_ISSUES: usize = 50;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RowIssue {
    pub row: usize,
    pub field: &'static str,
    pub code: &'static str,
    pub detail: String,
}

impl RowIssue {
    pub fn new(row: usize, field: &'static str, code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            row,
            field,
            code,
            detail: detail.into(),
        }
    }
}

// A message that can never succeed (corrupt, contract violation, unknown account). It goes to the dead-letter stream
// and is acknowledged so it does not block the consumer group.
#[derive(Debug, Clone, PartialEq)]
pub struct Rejection {
    pub code: &'static str,
    pub detail: String,
    pub issues: Vec<RowIssue>,
    pub issue_total: usize,
}

impl Rejection {
    pub fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self {
            code,
            detail: detail.into(),
            issues: Vec::new(),
            issue_total: 0,
        }
    }

    pub fn with_issues(code: &'static str, detail: impl Into<String>, mut issues: Vec<RowIssue>) -> Self {
        let issue_total = issues.len();
        issues.truncate(MAX_REPORTED_ISSUES);
        Self {
            code,
            detail: detail.into(),
            issues,
            issue_total,
        }
    }
}

impl fmt::Display for Rejection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.detail)
    }
}

// A failure that may go away on its own (R2 or Postgres hiccup, FX Rate not published yet). The message stays pending
// and the consumer claims it again after the idle time, up to the delivery limit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Transient {
    pub stage: &'static str,
    pub detail: String,
}

impl Transient {
    pub fn new(stage: &'static str, detail: impl Into<String>) -> Self {
        Self {
            stage,
            detail: detail.into(),
        }
    }
}

impl fmt::Display for Transient {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} failed: {}", self.stage, self.detail)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum ProcessError {
    Rejected(Rejection),
    Transient(Transient),
}

impl fmt::Display for ProcessError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(rejection) => rejection.fmt(f),
            Self::Transient(transient) => transient.fmt(f),
        }
    }
}

impl std::error::Error for ProcessError {}

impl From<Rejection> for ProcessError {
    fn from(value: Rejection) -> Self {
        Self::Rejected(value)
    }
}

impl From<Transient> for ProcessError {
    fn from(value: Transient) -> Self {
        Self::Transient(value)
    }
}
