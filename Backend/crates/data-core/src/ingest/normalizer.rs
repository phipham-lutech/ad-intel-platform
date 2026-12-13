use std::collections::HashMap;
use std::fmt;
use std::sync::Arc;

use contracts::ingest_raw_v1::{IngestRaw, IngestRawKind};

use super::account::AccountContext;
use super::rows::SourceRow;

// Everything a per-source normalizer needs. The payload is the decompressed Raw Payload parsed as JSON; the account
// carries the Ad Account timezone and currency. A normalizer only reads fields: it never converts time or currency.
pub struct NormalizeInput<'a> {
    pub message: &'a IngestRaw,
    pub account: &'a AccountContext,
    pub payload: &'a serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NormalizeError {
    pub detail: String,
}

impl NormalizeError {
    pub fn new(detail: impl Into<String>) -> Self {
        Self { detail: detail.into() }
    }
}

impl fmt::Display for NormalizeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.detail)
    }
}

impl std::error::Error for NormalizeError {}

// One implementation per source and kind (CORE-002 Meta, Google, TikTok; CORE-003 Adjust). It maps the source rows in
// payload order and leaves the Ad Account local hour and the Original Currency untouched; the ingest pipeline then
// validates them (FR-ING-06), moves each hour to UTC+7 and applies the FX Rate of its Reporting Date.
pub trait Normalizer: Send + Sync {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError>;
}

#[derive(Default, Clone)]
pub struct NormalizerRegistry {
    entries: HashMap<(String, IngestRawKind), Arc<dyn Normalizer>>,
}

impl NormalizerRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&mut self, source: &str, kind: IngestRawKind, normalizer: Arc<dyn Normalizer>) -> &mut Self {
        self.entries.insert((source.to_owned(), kind), normalizer);
        self
    }

    pub fn get(&self, source: &str, kind: IngestRawKind) -> Option<Arc<dyn Normalizer>> {
        self.entries.get(&(source.to_owned(), kind)).cloned()
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}
