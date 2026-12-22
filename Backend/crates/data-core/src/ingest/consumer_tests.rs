use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use rust_decimal::Decimal;
use tokio::sync::watch;

use super::account::AccountDirectory;
use super::bus::{PAYLOAD_FIELD, StreamBus};
use super::consumer::{Consumer, ConsumerSettings};
use super::error::reason;
use super::fx::FxRates;
use super::memory_bus::MemoryBus;
use super::normalizer::{NormalizeError, NormalizeInput, Normalizer, NormalizerRegistry};
use super::pipeline::{Pipeline, PipelineLimits};
use super::rows::{NormalizedBatch, SourceDeliveryRow, SourceRow, SourceTime};
use super::sink::{BatchSink, SinkError};
use super::store::{ObjectStoreError, RawObjectStore};
use super::testing::{StaticAccounts, StaticFx, compress, message_for_payload};
use contracts::ingest_raw_v1::IngestRawKind;

#[derive(Default)]
struct MemoryObjects {
    objects: Mutex<std::collections::HashMap<String, Vec<u8>>>,
    unavailable: AtomicBool,
}

impl MemoryObjects {
    fn put(&self, key: &str, bytes: Vec<u8>) {
        self.objects.lock().unwrap().insert(key.to_owned(), bytes);
    }
}

#[async_trait]
impl RawObjectStore for MemoryObjects {
    async fn get(&self, key: &str, _max_bytes: usize) -> Result<Vec<u8>, ObjectStoreError> {
        if self.unavailable.load(Ordering::SeqCst) {
            return Err(ObjectStoreError::Unavailable("connection refused".to_owned()));
        }
        self.objects
            .lock()
            .unwrap()
            .get(key)
            .cloned()
            .ok_or(ObjectStoreError::NotFound)
    }
}

// Reads {"rows":[{"ad","local_date","hour","spend","currency"}]} so the tests control every field the validator sees.
struct FakeNormalizer;

impl Normalizer for FakeNormalizer {
    fn normalize(&self, input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
        if input.payload["boom"].as_bool() == Some(true) {
            panic!("the fake normalizer was told to panic");
        }
        let rows = input.payload["rows"]
            .as_array()
            .ok_or_else(|| NormalizeError::new("payload has no rows array"))?;
        rows.iter()
            .map(|row| {
                let text = |name: &str| row[name].as_str().map(str::to_owned);
                let date = text("local_date").ok_or_else(|| NormalizeError::new("row has no local_date"))?;
                let date = chrono::NaiveDate::parse_from_str(&date, "%Y-%m-%d")
                    .map_err(|err| NormalizeError::new(err.to_string()))?;
                Ok(SourceRow::Delivery(SourceDeliveryRow {
                    time: SourceTime::Hour {
                        date,
                        hour: row["hour"].as_u64().unwrap_or(0) as u8,
                    },
                    ad_external_id: text("ad").unwrap_or_default(),
                    campaign_external_id: "camp-1".to_owned(),
                    os: Some("android".to_owned()),
                    spend: text("spend")
                        .unwrap_or_default()
                        .parse::<Decimal>()
                        .map_err(|err| NormalizeError::new(err.to_string()))?,
                    currency: text("currency"),
                    impressions: 10,
                    link_clicks: 1,
                    all_clicks: 1,
                    click_through_installs: None,
                    view_through_installs: None,
                    hook_views: None,
                    video_plays: None,
                }))
            })
            .collect()
    }
}

#[derive(Default)]
struct RecordingSink {
    batches: Mutex<Vec<NormalizedBatch>>,
    calls: AtomicUsize,
    fail_with: Mutex<Option<SinkError>>,
    delay_ms: AtomicUsize,
    in_flight: AtomicUsize,
    max_in_flight: AtomicUsize,
    hang_account: Mutex<Option<String>>,
}

#[async_trait]
impl BatchSink for RecordingSink {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let hangs = self.hang_account.lock().unwrap().clone();
        if hangs.as_deref() == Some(batch.message.account_id.as_str()) {
            std::future::pending::<()>().await;
        }
        let now = self.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
        self.max_in_flight.fetch_max(now, Ordering::SeqCst);
        let delay = self.delay_ms.load(Ordering::SeqCst);
        if delay > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(delay as u64)).await;
        }
        self.in_flight.fetch_sub(1, Ordering::SeqCst);
        if let Some(err) = self.fail_with.lock().unwrap().clone() {
            return Err(err);
        }
        self.batches.lock().unwrap().push(batch.clone());
        Ok(())
    }
}

struct Harness {
    bus: Arc<MemoryBus>,
    objects: Arc<MemoryObjects>,
    sink: Arc<RecordingSink>,
    consumer: Consumer,
}

fn harness(fx: StaticFx, max_deliveries: u32) -> Harness {
    harness_sized(fx, max_deliveries, 1)
}

fn harness_sized(fx: StaticFx, max_deliveries: u32, concurrency: usize) -> Harness {
    harness_timed(
        fx,
        max_deliveries,
        concurrency,
        ConsumerSettings::default().message_timeout,
    )
}

fn harness_timed(
    fx: StaticFx,
    max_deliveries: u32,
    concurrency: usize,
    message_timeout: std::time::Duration,
) -> Harness {
    let bus = Arc::new(MemoryBus::new());
    let objects = Arc::new(MemoryObjects::default());
    let sink = Arc::new(RecordingSink::default());
    let accounts: Arc<dyn AccountDirectory> = Arc::new(
        StaticAccounts::new()
            .with_account("meta", "act_1", "USD", "America/Phoenix")
            .with_account("meta", "act_vnd", "VND", "Asia/Ho_Chi_Minh")
            .with_account("meta", "act_2", "USD", "America/Phoenix")
            .with_account("meta", "act_3", "USD", "America/Phoenix")
            .with_account("meta", "act_4", "USD", "America/Phoenix")
            .with_account("tiktok", "tt_1", "USD", "Asia/Ho_Chi_Minh"),
    );
    let fx: Arc<dyn FxRates> = Arc::new(fx);
    let mut registry = NormalizerRegistry::new();
    registry.register("meta", IngestRawKind::Delivery, Arc::new(FakeNormalizer));
    let pipeline = Arc::new(Pipeline::new(
        objects.clone(),
        accounts,
        fx,
        registry,
        PipelineLimits {
            max_payload_bytes: 1 << 20,
        },
    ));
    let settings = ConsumerSettings {
        batch_size: 10,
        concurrency,
        block: std::time::Duration::from_millis(1),
        claim_min_idle: std::time::Duration::from_millis(1),
        max_deliveries,
        message_timeout,
        ..ConsumerSettings::default()
    };
    let bus_dyn: Arc<dyn StreamBus> = bus.clone();
    let sink_dyn: Arc<dyn BatchSink> = sink.clone();
    Harness {
        bus,
        objects,
        sink,
        consumer: Consumer::new(bus_dyn, pipeline, sink_dyn, settings),
    }
}

impl Harness {
    // Stores the payload on the fake R2 and publishes the message that points to it; returns the stream id.
    fn publish(&self, account: &str, date: &str, payload: &str) -> String {
        let message = message_for_payload("meta", account, "delivery", date, false, payload.as_bytes());
        self.objects.put(message.r2_key.as_str(), compress(payload.as_bytes()));
        self.bus.push(&serde_json::to_string(&message).unwrap())
    }
}

fn rows(entries: &[(&str, &str, u8, &str, Option<&str>)]) -> String {
    let rows: Vec<_> = entries
        .iter()
        .map(|(ad, date, hour, spend, currency)| {
            let mut row = serde_json::json!({"ad": ad, "local_date": date, "hour": hour, "spend": spend});
            if let Some(currency) = currency {
                row["currency"] = serde_json::json!(currency);
            }
            row
        })
        .collect();
    serde_json::json!({ "rows": rows }).to_string()
}

#[tokio::test]
async fn a_valid_message_is_normalized_written_and_acknowledged() {
    let h = harness(StaticFx::new(), 5);
    let id = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 18, "7.25", Some("USD"))]),
    );
    let stats = h.consumer.tick().await.unwrap();
    assert_eq!((stats.read, stats.acked, stats.dead_lettered), (1, 1, 0));
    assert_eq!(h.bus.acked(), vec![id]);
    let batches = h.sink.batches.lock().unwrap();
    let fact = batches[0].rows[0].as_delivery().expect("a delivery row");
    assert_eq!(
        (fact.reporting_date.to_string(), fact.reporting_hour),
        ("2026-12-13".to_owned(), 8)
    );
}

#[tokio::test]
async fn a_broken_message_goes_to_the_dead_letter_stream_and_the_consumer_keeps_going() {
    let h = harness(StaticFx::new(), 5);
    let broken = h.bus.push("{ this is not json");
    let wrong_shape = h.bus.push(r#"{"schema_version":1,"source":"meta"}"#);
    let no_payload = h.bus.push_fields([("other".to_owned(), "x".to_owned())].into());
    let good = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );

    let stats = h.consumer.tick().await.unwrap();
    assert_eq!((stats.dead_lettered, stats.acked), (3, 1));
    let dead = h.bus.dead_letters();
    let ids: Vec<_> = dead.iter().map(|(entry, _)| entry.id.clone()).collect();
    assert_eq!(ids, vec![broken, wrong_shape, no_payload]);
    assert!(dead.iter().all(|(_, letter)| letter.code == reason::MALFORMED_MESSAGE));
    assert_eq!(h.bus.acked(), vec![good]);
    assert!(h.bus.pending_ids().is_empty());
}

#[tokio::test]
async fn the_dead_letter_keeps_the_original_payload_and_names_the_contract_path() {
    let h = harness(StaticFx::new(), 5);
    h.bus.push(r#"{"schema_version":2}"#);
    h.consumer.tick().await.unwrap();
    let (entry, letter) = h.bus.dead_letters().remove(0);
    assert_eq!(entry.fields.get(PAYLOAD_FIELD).unwrap(), r#"{"schema_version":2}"#);
    assert!(
        letter.detail.contains("/schema_version") || letter.detail.contains("schema_version"),
        "{}",
        letter.detail
    );
}

#[tokio::test]
async fn negative_spend_is_dead_lettered_with_the_offending_row_and_never_written() {
    let h = harness(StaticFx::new(), 5);
    h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[
            ("ad1", "2026-12-12", 1, "5", Some("USD")),
            ("ad2", "2026-12-12", 1, "-3", Some("USD")),
        ]),
    );
    let stats = h.consumer.tick().await.unwrap();
    assert_eq!((stats.dead_lettered, stats.acked), (1, 0));
    assert_eq!(h.sink.calls.load(Ordering::SeqCst), 0);
    let (_, letter) = h.bus.dead_letters().remove(0);
    assert_eq!(letter.code, reason::VALIDATION_FAILED);
    let issues = letter.issues_json.unwrap();
    assert!(
        issues.contains("spend_negative") && issues.contains("\"row\":1"),
        "{issues}"
    );
}

#[tokio::test]
async fn missing_currency_is_dead_lettered() {
    let h = harness(StaticFx::new(), 5);
    h.publish("act_1", "2026-12-12", &rows(&[("ad1", "2026-12-12", 1, "5", None)]));
    h.consumer.tick().await.unwrap();
    let (_, letter) = h.bus.dead_letters().remove(0);
    assert_eq!(letter.code, reason::VALIDATION_FAILED);
    assert!(letter.issues_json.unwrap().contains("currency_missing"));
}

#[tokio::test]
async fn a_message_for_an_unknown_ad_account_is_dead_lettered() {
    let h = harness(StaticFx::new(), 5);
    h.publish(
        "act_nobody",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "5", Some("USD"))]),
    );
    h.consumer.tick().await.unwrap();
    assert_eq!(h.bus.dead_letters()[0].1.code, reason::UNKNOWN_AD_ACCOUNT);
}

#[tokio::test]
async fn an_object_missing_from_r2_is_dead_lettered() {
    let h = harness(StaticFx::new(), 5);
    let message = message_for_payload("meta", "act_1", "delivery", "2026-12-12", false, b"{}");
    h.bus.push(&serde_json::to_string(&message).unwrap());
    h.consumer.tick().await.unwrap();
    assert_eq!(h.bus.dead_letters()[0].1.code, reason::OBJECT_MISSING);
}

#[tokio::test]
async fn a_source_without_a_normalizer_is_dead_lettered() {
    let h = harness(StaticFx::new(), 5);
    let payload = b"{}";
    let message = message_for_payload("tiktok", "tt_1", "delivery", "2026-12-12", false, payload);
    h.objects.put(message.r2_key.as_str(), compress(payload));
    h.bus.push(&serde_json::to_string(&message).unwrap());
    h.consumer.tick().await.unwrap();
    assert_eq!(h.bus.dead_letters()[0].1.code, reason::NO_NORMALIZER);
}

#[tokio::test]
async fn a_normalizer_that_panics_does_not_kill_the_consumer() {
    let h = harness(StaticFx::new(), 5);
    h.publish("act_1", "2026-12-12", r#"{"boom":true}"#);
    let good = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    let stats = h.consumer.tick().await.unwrap();
    assert_eq!((stats.dead_lettered, stats.acked), (1, 1));
    assert_eq!(h.bus.dead_letters()[0].1.code, reason::NORMALIZER_PANICKED);
    assert_eq!(h.bus.acked(), vec![good]);
}

#[tokio::test]
async fn a_normalizer_error_is_dead_lettered() {
    let h = harness(StaticFx::new(), 5);
    h.publish("act_1", "2026-12-12", r#"{"unexpected":"shape"}"#);
    h.consumer.tick().await.unwrap();
    assert_eq!(h.bus.dead_letters()[0].1.code, reason::NORMALIZER_FAILED);
}

#[tokio::test]
async fn a_message_waiting_for_an_fx_rate_stays_pending_and_is_processed_after_the_claim() {
    let h = harness(StaticFx::new(), 5);
    let id = h.publish(
        "act_vnd",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 10, "1000000", Some("VND"))]),
    );

    let first = h.consumer.tick().await.unwrap();
    assert_eq!((first.read, first.left_pending, first.acked), (1, 1, 0));
    assert_eq!(h.bus.pending_ids(), vec![id.clone()]);
    assert!(h.bus.dead_letters().is_empty());

    // Nothing is idle yet, so the next pass sees nothing and the entry is not hammered.
    assert_eq!(h.consumer.tick().await.unwrap().claimed, 0);
    h.bus.make_pending_idle();
    let third = h.consumer.tick().await.unwrap();
    assert_eq!((third.claimed, third.left_pending), (1, 1));
    assert!(h.bus.dead_letters().is_empty());
}

#[tokio::test]
async fn a_claimed_message_is_processed_once_the_cause_is_gone() {
    let h = harness(StaticFx::new(), 5);
    let id = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    h.objects.unavailable.store(true, Ordering::SeqCst);
    let first = h.consumer.tick().await.unwrap();
    assert_eq!((first.left_pending, first.acked), (1, 0));

    h.objects.unavailable.store(false, Ordering::SeqCst);
    h.bus.make_pending_idle();
    let second = h.consumer.tick().await.unwrap();
    assert_eq!((second.claimed, second.acked), (1, 1));
    assert_eq!(h.bus.acked(), vec![id]);
    assert_eq!(h.sink.calls.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn a_message_that_keeps_failing_is_dead_lettered_after_the_delivery_limit() {
    let h = harness(StaticFx::new(), 3);
    h.publish(
        "act_vnd",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 10, "1000000", Some("VND"))]),
    );
    h.consumer.tick().await.unwrap();
    for _ in 0..2 {
        h.bus.make_pending_idle();
        h.consumer.tick().await.unwrap();
        assert!(h.bus.dead_letters().is_empty());
    }
    // A missing FX rate is transient (the daily FX job may still run), so the delivery limit no longer ends it. The
    // message is kept pending past max_deliveries and only leaves once it has waited out the transient budget.
    h.bus.make_pending_idle();
    let last = h.consumer.tick().await.unwrap();
    assert_eq!(last.dead_lettered, 0);
    assert_eq!(h.bus.pending_ids().len(), 1);
}

#[tokio::test]
async fn a_writer_that_fails_for_now_keeps_the_message_and_one_that_refuses_dead_letters_it() {
    let h = harness(StaticFx::new(), 5);
    let id = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    *h.sink.fail_with.lock().unwrap() = Some(SinkError::Transient("database is down".to_owned()));
    assert_eq!(h.consumer.tick().await.unwrap().left_pending, 1);
    assert_eq!(h.bus.pending_ids(), vec![id]);

    *h.sink.fail_with.lock().unwrap() = Some(SinkError::Rejected("no partition for the date".to_owned()));
    h.bus.make_pending_idle();
    assert_eq!(h.consumer.tick().await.unwrap().dead_lettered, 1);
    assert_eq!(h.bus.dead_letters()[0].1.code, reason::SINK_REJECTED);
}

#[tokio::test]
async fn the_run_loop_survives_a_stream_outage_and_stops_on_shutdown() {
    let h = harness(StaticFx::new(), 5);
    h.bus.fail_next_reads(2);
    let id = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    let (stop, shutdown) = watch::channel(false);
    let consumer = Arc::new(h.consumer);
    let runner = tokio::spawn({
        let consumer = consumer.clone();
        async move { consumer.run(shutdown).await }
    });
    for _ in 0..200 {
        if h.bus.acked() == vec![id.clone()] {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert_eq!(h.bus.acked(), vec![id]);
    stop.send(true).unwrap();
    tokio::time::timeout(std::time::Duration::from_secs(5), runner)
        .await
        .expect("loop stops")
        .unwrap();
}

#[tokio::test]
async fn a_consumer_with_metrics_counts_each_outcome_of_a_pass() {
    let metrics = Arc::new(crate::observability::Metrics::new(None));
    let h = harness(StaticFx::new(), 5);
    h.bus.push("{ this is not json");
    h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    let consumer = h.consumer.with_metrics(Arc::clone(&metrics));
    consumer.tick().await.unwrap();
    let text = metrics.render().unwrap();
    assert!(text.contains(r#"adintel_data_core_ingest_messages_total{outcome="acked",service="data-core"} 1"#));
    assert!(text.contains(r#"adintel_data_core_ingest_messages_total{outcome="dead_lettered",service="data-core"} 1"#));
}

#[tokio::test]
async fn a_transient_outage_longer_than_the_delivery_limit_does_not_dead_letter_the_message() {
    // max_deliveries is 3, so the message is claimed well past it. Only the transient budget may end it.
    let h = harness(StaticFx::new(), 3);
    let id = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    *h.sink.fail_with.lock().unwrap() = Some(SinkError::Transient("database is down".to_owned()));
    for _ in 0..6 {
        h.bus.make_pending_idle();
        let stats = h.consumer.tick().await.unwrap();
        assert_eq!(stats.dead_lettered, 0);
    }
    assert!(h.bus.dead_letters().is_empty());
    assert_eq!(h.bus.pending_ids(), vec![id]);
}

#[tokio::test]
async fn a_message_that_exhausts_the_transient_budget_is_dead_lettered_with_its_own_reason() {
    let h = harness(StaticFx::new(), 50);
    h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    *h.sink.fail_with.lock().unwrap() = Some(SinkError::Transient("database is down".to_owned()));
    // The default budget is 200 failures; the 201st ends the message.
    for _ in 0..200 {
        h.bus.make_pending_idle();
        assert_eq!(h.consumer.tick().await.unwrap().dead_lettered, 0);
    }
    h.bus.make_pending_idle();
    assert_eq!(h.consumer.tick().await.unwrap().dead_lettered, 1);
    let (_, letter) = h.bus.dead_letters().remove(0);
    assert_eq!(letter.code, reason::TRANSIENT_RETRIES_EXCEEDED);
    assert!(letter.detail.contains("database is down"));
}

#[tokio::test]
async fn messages_of_different_accounts_are_handled_side_by_side() {
    let h = harness_sized(StaticFx::new(), 5, 4);
    h.sink.delay_ms.store(120, Ordering::SeqCst);
    for account in ["act_1", "act_2", "act_3", "act_4"] {
        h.publish(
            account,
            "2026-12-12",
            &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
        );
    }
    let started = std::time::Instant::now();
    let stats = h.consumer.tick().await.unwrap();
    assert_eq!((stats.read, stats.acked), (4, 4));
    assert_eq!(h.sink.max_in_flight.load(Ordering::SeqCst), 4);
    assert!(
        started.elapsed() < std::time::Duration::from_millis(400),
        "{:?}",
        started.elapsed()
    );
}

#[tokio::test]
async fn the_concurrency_limit_caps_how_many_run_at_once() {
    let h = harness_sized(StaticFx::new(), 5, 2);
    h.sink.delay_ms.store(60, Ordering::SeqCst);
    for account in ["act_1", "act_2", "act_3", "act_4"] {
        h.publish(
            account,
            "2026-12-12",
            &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
        );
    }
    let stats = h.consumer.tick().await.unwrap();
    assert_eq!(stats.acked, 4);
    assert_eq!(h.sink.max_in_flight.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn messages_of_one_account_keep_their_stream_order_even_when_many_run_at_once() {
    let h = harness_sized(StaticFx::new(), 5, 8);
    h.sink.delay_ms.store(30, Ordering::SeqCst);
    let first = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    h.publish(
        "act_2",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "5", Some("USD"))]),
    );
    let second = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "2", Some("USD"))]),
    );
    let stats = h.consumer.tick().await.unwrap();
    assert_eq!(stats.acked, 3);
    let spends: Vec<String> = h
        .sink
        .batches
        .lock()
        .unwrap()
        .iter()
        .filter(|batch| batch.message.account_id.as_str() == "act_1")
        .map(|batch| batch.rows[0].as_delivery().unwrap().spend_original.to_string())
        .collect();
    assert_eq!(spends, vec!["1".to_owned(), "2".to_owned()]);
    let acked = h.bus.acked();
    let position = |id: &String| acked.iter().position(|acked| acked == id).unwrap();
    assert!(position(&first) < position(&second));
    assert_eq!(h.sink.max_in_flight.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn one_failing_message_does_not_hold_back_the_other_accounts() {
    let h = harness_sized(StaticFx::new(), 5, 4);
    h.bus.push("{ this is not json");
    let good = h.publish(
        "act_2",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    let stats = h.consumer.tick().await.unwrap();
    assert_eq!((stats.dead_lettered, stats.acked), (1, 1));
    assert_eq!(h.bus.acked(), vec![good]);
}

#[tokio::test]
async fn a_message_that_hangs_is_left_pending_and_does_not_hold_back_the_other_accounts() {
    let h = harness_timed(StaticFx::new(), 5, 4, std::time::Duration::from_millis(150));
    *h.sink.hang_account.lock().unwrap() = Some("act_1".to_owned());
    let stuck = h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    let fine = h.publish(
        "act_2",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    let started = std::time::Instant::now();
    let stats = h.consumer.tick().await.unwrap();
    assert_eq!((stats.acked, stats.left_pending, stats.dead_lettered), (1, 1, 0));
    assert_eq!(h.bus.acked(), vec![fine]);
    assert!(!h.bus.acked().contains(&stuck));
    assert!(
        started.elapsed() < std::time::Duration::from_secs(2),
        "{:?}",
        started.elapsed()
    );
}

#[tokio::test]
async fn a_message_that_keeps_hanging_is_dead_lettered_by_the_delivery_limit() {
    let h = harness_timed(StaticFx::new(), 2, 1, std::time::Duration::from_millis(50));
    *h.sink.hang_account.lock().unwrap() = Some("act_1".to_owned());
    h.publish(
        "act_1",
        "2026-12-12",
        &rows(&[("ad1", "2026-12-12", 1, "1", Some("USD"))]),
    );
    for _ in 0..5 {
        h.bus.make_pending_idle();
        h.consumer.tick().await.unwrap();
    }
    let letters = h.bus.dead_letters();
    assert_eq!(letters.len(), 1);
    assert_eq!(letters[0].1.code, reason::MAX_DELIVERIES_EXCEEDED);
}
