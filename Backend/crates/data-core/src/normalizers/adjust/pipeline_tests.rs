// The Adjust normalizers inside the real ingest pipeline: message text in, normalized batch out, with an in-memory R2.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use contracts::ingest_raw_v1::IngestRawKind;
use serde_json::{Value, json};

use crate::ingest::error::{ProcessError, reason};
use crate::ingest::pipeline::{Pipeline, PipelineLimits};
use crate::ingest::rows::FactRow;
use crate::ingest::store::{ObjectStoreError, RawObjectStore};
use crate::ingest::testing::{StaticAccounts, StaticFx, compress};

use super::testing::{message, registry};
use super::*;

#[derive(Default)]
struct MemoryObjects {
    objects: Mutex<HashMap<String, Vec<u8>>>,
}

#[async_trait]
impl RawObjectStore for MemoryObjects {
    async fn get(&self, key: &str, _max_bytes: usize) -> Result<Vec<u8>, ObjectStoreError> {
        self.objects
            .lock()
            .unwrap()
            .get(key)
            .cloned()
            .ok_or(ObjectStoreError::NotFound)
    }
}

async fn process(kind: IngestRawKind, payload: &Value) -> Result<crate::ingest::rows::NormalizedBatch, ProcessError> {
    let message = message(kind, payload);
    let bytes = serde_json::to_vec(payload).unwrap();
    let objects = Arc::new(MemoryObjects::default());
    objects
        .objects
        .lock()
        .unwrap()
        .insert(message.r2_key.to_string(), compress(&bytes));
    let pipeline = Pipeline::new(
        objects,
        Arc::new(StaticAccounts::new()),
        Arc::new(StaticFx::new()),
        registry(AdjustSettings::default()),
        PipelineLimits::default(),
    );
    pipeline.process(&serde_json::to_string(&message).unwrap()).await
}

fn row(day: &str, campaign: &str) -> Value {
    json!({"day": day, "campaign_id_network": campaign, "app_token": "tok_a", "os_name": "android"})
}

#[tokio::test]
async fn a_cohort_message_becomes_cohort_facts_without_any_fx_or_hour_mapping() {
    let mut pending = row("2026-12-12", "c1");
    pending["clicks"] = json!("40");
    let mut zero = row("2026-12-10", "c2");
    zero["installs"] = json!("0");
    zero["ad_revenue_d0"] = json!("0");
    let batch = process(IngestRawKind::Cohort, &json!({"rows": [pending, zero]}))
        .await
        .unwrap();
    assert!(batch.warnings.is_empty());
    assert!(!batch.fx_provisional);
    assert_eq!(batch.account.source, "adjust");
    let facts: Vec<_> = batch
        .rows
        .iter()
        .map(|fact| match fact {
            FactRow::Cohort(cohort) => cohort,
            other => panic!("cohort fact expected, got {other:?}"),
        })
        .collect();
    assert_eq!(facts[0].attributed_installs, None);
    assert_eq!(facts[1].attributed_installs, Some(0));
    assert_eq!(
        facts[0].install_date.to_string(),
        "2026-12-12",
        "Adjust days already are Reporting Dates"
    );
}

#[tokio::test]
async fn a_skan_message_becomes_skan_facts_only() {
    let mut line = row("2026-12-12", "c1");
    line["os_name"] = json!("ios");
    line["conversion_value"] = json!("5");
    line["skad_installs"] = json!("3");
    line["skad_revenue"] = json!("4.50");
    let batch = process(IngestRawKind::Skan, &json!({"rows": [line]})).await.unwrap();
    assert_eq!(batch.rows.len(), 1);
    assert!(matches!(&batch.rows[0], FactRow::Skan(fact) if fact.installs == 3 && fact.estimated));
}

#[tokio::test]
async fn an_active_revenue_message_becomes_active_revenue_facts() {
    let mut line = row("2026-12-12", "c1");
    line["ad_revenue"] = json!("0");
    let batch = process(IngestRawKind::ActiveAdRevenue, &json!({"rows": [line]}))
        .await
        .unwrap();
    assert!(matches!(&batch.rows[0], FactRow::ActiveRevenue(fact) if fact.ad_rev.is_zero()));
}

#[tokio::test]
async fn a_cohort_payload_with_a_negative_install_count_is_rejected_whole() {
    let mut bad = row("2026-12-12", "c1");
    bad["installs"] = json!("-3");
    let ProcessError::Rejected(rejection) =
        process(IngestRawKind::Cohort, &json!({"rows": [row("2026-12-11", "c0"), bad]}))
            .await
            .unwrap_err()
    else {
        panic!("a rejection is expected");
    };
    assert_eq!(rejection.code, reason::VALIDATION_FAILED);
    assert_eq!(rejection.issues[0].row, 1);
    assert_eq!(rejection.issues[0].field, "attributed_installs");
}

#[tokio::test]
async fn a_payload_that_is_not_a_report_is_rejected_by_the_normalizer() {
    let ProcessError::Rejected(rejection) = process(IngestRawKind::Cohort, &json!({"data": []})).await.unwrap_err()
    else {
        panic!("a rejection is expected");
    };
    assert_eq!(rejection.code, reason::NORMALIZER_FAILED);
}

#[tokio::test]
async fn an_adjust_delivery_message_has_no_normalizer() {
    let ProcessError::Rejected(rejection) = process(IngestRawKind::Delivery, &json!({"rows": []}))
        .await
        .unwrap_err()
    else {
        panic!("a rejection is expected");
    };
    assert_eq!(rejection.code, reason::NO_NORMALIZER);
}
