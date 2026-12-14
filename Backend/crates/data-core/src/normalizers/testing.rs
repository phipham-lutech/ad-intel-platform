use contracts::ingest_raw_v1::IngestRawKind;
use serde_json::Value;

use crate::ingest::account::AccountContext;
use crate::ingest::normalizer::{NormalizeError, NormalizeInput, Normalizer};
use crate::ingest::rows::{SourceDeliveryRow, SourceRow, SourceTime};
use crate::ingest::structure::SourceStructure;
use crate::ingest::testing::message_for_payload;

pub const ACCOUNT: &str = "9900000011001";

pub fn account(source: &str, currency: &str, timezone: &str) -> AccountContext {
    AccountContext {
        source: source.to_owned(),
        external_id: ACCOUNT.to_owned(),
        ad_account_id: None,
        currency: Some(currency.to_owned()),
        timezone: timezone.parse().expect("test timezone"),
    }
}

pub fn run(
    normalizer: &dyn Normalizer,
    source: &str,
    kind: IngestRawKind,
    hourly_unavailable: bool,
    payload: &Value,
) -> Result<Vec<SourceRow>, NormalizeError> {
    let bytes = serde_json::to_vec(payload).expect("test payload");
    let message = message_for_payload(
        source,
        ACCOUNT,
        &kind.to_string(),
        "2026-12-12",
        hourly_unavailable,
        &bytes,
    );
    normalizer.normalize(&NormalizeInput {
        message: &message,
        account: &account(source, "USD", "Asia/Ho_Chi_Minh"),
        payload,
    })
}

pub fn deliveries(rows: Vec<SourceRow>) -> Vec<SourceDeliveryRow> {
    rows.into_iter()
        .map(|row| match row {
            SourceRow::Delivery(delivery) => delivery,
            other => panic!("expected a delivery row, got {other:?}"),
        })
        .collect()
}

pub fn structure(rows: Vec<SourceRow>) -> SourceStructure {
    let mut found = rows.into_iter().map(|row| match row {
        SourceRow::Structure(structure) => structure,
        other => panic!("expected a structure row, got {other:?}"),
    });
    let structure = found.next().expect("one structure row");
    assert!(found.next().is_none(), "a payload gives one structure row");
    structure
}

pub fn hour(date: &str, hour: u8) -> SourceTime {
    SourceTime::Hour {
        date: date.parse().expect("test date"),
        hour,
    }
}
