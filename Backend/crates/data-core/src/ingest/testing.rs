// Support for the tests of this crate and of the per-source normalizers: in-memory stand-ins for the services the
// ingest pipeline talks to, and builders for contract-valid messages.

use std::collections::HashMap;

use async_trait::async_trait;
use chrono::NaiveDate;
use contracts::ingest_raw_v1::IngestRaw;
use rust_decimal::Decimal;
use sha2::{Digest, Sha256};

use super::account::{AccountDirectory, AccountRecord};
use super::error::Transient;
use super::fx::{DatedRate, FxRates};

#[derive(Default)]
pub struct StaticFx {
    rates: HashMap<String, Vec<DatedRate>>,
}

impl StaticFx {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_rate(mut self, currency: &str, date: &str, rate: &str) -> Self {
        let rate_date = NaiveDate::parse_from_str(date, "%Y-%m-%d").expect("fixture date");
        let rate = rate.parse::<Decimal>().expect("fixture rate");
        self.rates
            .entry(currency.to_owned())
            .or_default()
            .push(DatedRate { rate_date, rate });
        self
    }
}

#[async_trait]
impl FxRates for StaticFx {
    async fn latest_on_or_before(&self, currency: &str, date: NaiveDate) -> Result<Option<DatedRate>, Transient> {
        Ok(self
            .rates
            .get(currency)
            .and_then(|rates| {
                rates
                    .iter()
                    .filter(|rate| rate.rate_date <= date)
                    .max_by_key(|rate| rate.rate_date)
            })
            .copied())
    }
}

#[derive(Default)]
pub struct StaticAccounts {
    records: HashMap<(String, String), AccountRecord>,
    next_id: u128,
}

impl StaticAccounts {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_account(mut self, platform: &str, external_id: &str, currency: &str, timezone: &str) -> Self {
        self.next_id += 1;
        let record = AccountRecord {
            ad_account_id: Some(sqlx::types::Uuid::from_u128(self.next_id)),
            currency: currency.to_owned(),
            timezone: timezone.to_owned(),
        };
        self.records
            .insert((platform.to_owned(), external_id.to_owned()), record);
        self
    }
}

#[async_trait]
impl AccountDirectory for StaticAccounts {
    async fn find(&self, platform_code: &str, external_id: &str) -> Result<Option<AccountRecord>, Transient> {
        Ok(self
            .records
            .get(&(platform_code.to_owned(), external_id.to_owned()))
            .cloned())
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

// A message whose r2_key and sha256 are the real ones of `payload` (the uncompressed JSON bytes).
pub fn message_for_payload(
    source: &str,
    account_id: &str,
    kind: &str,
    reporting_date: &str,
    hourly_unavailable: bool,
    payload: &[u8],
) -> IngestRaw {
    let sha256 = sha256_hex(payload);
    serde_json::from_value(serde_json::json!({
        "schema_version": 1,
        "source": source,
        "account_id": account_id,
        "kind": kind,
        "reporting_date": reporting_date,
        "hours": [],
        "hourly_unavailable": hourly_unavailable,
        "r2_key": format!("raw/{source}/{reporting_date}/{account_id}_{sha256}.json.zst"),
        "sha256": sha256,
        "fetched_at": "2026-12-13T00:10:00+07:00",
        "fx_provisional": false,
    }))
    .expect("contract-valid message")
}

pub fn sample_message(source: &str, account_id: &str, reporting_date: &str, hourly_unavailable: bool) -> IngestRaw {
    message_for_payload(
        source,
        account_id,
        "delivery",
        reporting_date,
        hourly_unavailable,
        b"{}",
    )
}

pub fn compress(payload: &[u8]) -> Vec<u8> {
    zstd::stream::encode_all(payload, 3).expect("zstd encode")
}
