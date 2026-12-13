// Support for the tests of the Adjust normalizers and of the writer that stores their facts: runs a payload through the
// registered normalizer and the ingest finalizer the way the pipeline does, without Redis, R2 or Postgres.

use contracts::ingest_raw_v1::{IngestRaw, IngestRawKind};
use serde_json::Value;

use crate::ingest::account::AccountContext;
use crate::ingest::finalize::finalize;
use crate::ingest::normalizer::{NormalizeInput, NormalizerRegistry};
use crate::ingest::rows::FactRow;
use crate::ingest::testing::{StaticFx, message_for_payload};

use super::{AdjustSettings, SOURCE, register};

pub const FIXTURE_APP_TOKEN: &str = "demo_adjust_token_puzzle_android";

pub fn registry(settings: AdjustSettings) -> NormalizerRegistry {
    let mut registry = NormalizerRegistry::new();
    register(&mut registry, settings);
    registry
}

// The first app token of the payload rows, which is the account id of the message the worker would have published.
pub fn app_token_of(payload: &Value) -> String {
    payload["rows"]
        .as_array()
        .and_then(|rows| rows.first())
        .and_then(|row| row["app_token"].as_str())
        .unwrap_or(FIXTURE_APP_TOKEN)
        .to_owned()
}

pub fn message(kind: IngestRawKind, payload: &Value) -> IngestRaw {
    let bytes = serde_json::to_vec(payload).expect("payload is JSON");
    message_for_payload(
        SOURCE,
        &app_token_of(payload),
        kind.as_str(),
        "2026-12-13",
        false,
        &bytes,
    )
}

// Facts of an Adjust payload of `kind`, fetched at the time `message_for_payload` stamps (2026-12-13 00:10 UTC+7).
pub async fn facts_of(kind: IngestRawKind, payload: &Value, settings: AdjustSettings) -> Vec<FactRow> {
    let message = message(kind, payload);
    let account = AccountContext::adjust(&app_token_of(payload));
    let normalizer = registry(settings)
        .get(SOURCE, kind)
        .expect("an Adjust normalizer is registered for the kind");
    let rows = normalizer
        .normalize(&NormalizeInput {
            message: &message,
            account: &account,
            payload,
        })
        .expect("the payload normalizes");
    finalize(&message, &account, &StaticFx::new(), rows)
        .await
        .expect("the rows are valid")
        .rows
}
