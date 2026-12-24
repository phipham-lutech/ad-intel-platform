// Anomaly Hold (FR-ING-08) end to end through the writer: a held hour is not written, the watermark says anomaly_hold,
// and the hold ends either by a consistent later pull or by an operator.

mod writer_support;

use std::sync::Mutex;

use async_trait::async_trait;
use data_core::anomaly::AnomalyConfig;
use data_core::ingest::account::AccountContext;
use data_core::ingest::error::ProcessError;
use data_core::ingest::rows::NormalizedBatch;
use data_core::writer::release::HeldBatchLoader;
use data_core::writer::{PgWriter, WriterConfig};
use sqlx::types::Uuid;
use writer_support::*;

const NOW: &str = "2026-12-12T12:00:00+07:00";
// Hour 10 of 2026-12-12 ended at 11:00, so a pull at 11:30 sees a complete hour.
const AFTER_HOUR_10: &str = "2026-12-12T11:30:00+07:00";

struct World {
    db: TestDb,
    account: AccountContext,
    writer: PgWriter,
}

impl World {
    async fn done(self) {
        self.db.drop_database().await;
    }
}

// Four earlier days of hour 10 at 100 USD (a baseline of 100) and a normal first reading of today at 100. The Anomaly
// Hold path runs only with ANOMALY_BLOCKING on, so these tests turn it on.
async fn world() -> Option<World> {
    world_with(true).await
}

async fn world_with(blocking: bool) -> Option<World> {
    let url = database_url()?;
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = configured_writer_at(&db, NOW, blocking);
    seed_history(&writer, &account, "2026-12-08", 4, 10, "100").await;
    let today = batch(
        &account,
        "today-1",
        "2026-12-12T10:20:00+07:00",
        vec![fact("ad-1", "2026-12-12", 10, "100")],
    );
    writer.write_batch(&today, None).await.unwrap();
    Some(World { db, account, writer })
}

fn configured_writer_at(db: &TestDb, now: &str, blocking: bool) -> PgWriter {
    let config = WriterConfig {
        anomaly: AnomalyConfig {
            blocking,
            ..AnomalyConfig::default()
        },
        ..WriterConfig::default()
    };
    writer_at(db, now).with_config(config)
}

async fn pull(
    world: &World,
    tag: &str,
    fetched_at: &str,
    rows: Vec<data_core::ingest::rows::DeliveryFact>,
) -> NormalizedBatch {
    let pulled = batch(&world.account, tag, fetched_at, rows);
    world.writer.write_batch(&pulled, None).await.unwrap();
    pulled
}

type HoldRow = (String, String, String, String, Option<Uuid>);

async fn holds(db: &TestDb) -> Vec<HoldRow> {
    sqlx::query_as(
        "SELECT rule, status, observed::text, baseline::text, resolved_by FROM anomaly_holds ORDER BY created_at, rule",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

async fn open_alerts(db: &TestDb) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM data_health_alerts WHERE kind = 'anomaly' AND status = 'open'")
        .fetch_one(&db.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn spend_above_three_times_the_seven_day_average_holds_the_batch_and_leaves_the_fact_alone() {
    let Some(world) = world().await else { return };
    let db = &world.db;

    let spike = pull(
        &world,
        "spike",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "400")],
    )
    .await;

    assert_eq!(
        db.spend_of("2026-12-12", 10, "ad-1").await,
        Some(dec("100")),
        "the stored fact did not change"
    );
    assert_eq!(
        db.watermark_status(&world.account, "2026-12-12", 10).await.as_deref(),
        Some("anomaly_hold")
    );
    let stored = holds(db).await;
    assert_eq!(stored.len(), 1);
    assert_eq!(&stored[0].0, "SPEND_SPIKE");
    assert_eq!(&stored[0].1, "open");
    assert_eq!(dec(&stored[0].2), dec("400"));
    assert_eq!(dec(&stored[0].3), dec("100"));
    assert_eq!(stored[0].4, None);
    assert_eq!(open_alerts(db).await, 1);
    let (r2_key, sha): (String, String) = sqlx::query_as(
        "SELECT r2_key, payload_sha256 FROM ingestion_watermarks \
         WHERE reporting_date = '2026-12-12' AND reporting_hour = 10",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        (r2_key.as_str(), sha.as_str()),
        (spike.message.r2_key.as_str(), spike.message.sha256.as_str())
    );
    world.done().await;
}

#[tokio::test]
async fn exactly_three_times_the_average_is_not_held() {
    let Some(world) = world().await else { return };

    pull(
        &world,
        "edge",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "300")],
    )
    .await;

    assert_eq!(world.db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("300")));
    assert_eq!(
        world
            .db
            .watermark_status(&world.account, "2026-12-12", 10)
            .await
            .as_deref(),
        Some("ok")
    );
    assert!(holds(&world.db).await.is_empty());
    world.done().await;
}

#[tokio::test]
async fn the_hours_of_a_batch_that_are_not_anomalous_are_written_while_one_hour_is_held() {
    let Some(world) = world().await else { return };
    seed_history(&world.writer, &world.account, "2026-12-08", 4, 12, "50").await;

    pull(
        &world,
        "mixed",
        AFTER_HOUR_10,
        vec![
            fact("ad-1", "2026-12-12", 10, "400"),
            fact("ad-1", "2026-12-12", 12, "60"),
        ],
    )
    .await;

    assert_eq!(world.db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("100")));
    assert_eq!(world.db.spend_of("2026-12-12", 12, "ad-1").await, Some(dec("60")));
    assert_eq!(
        world
            .db
            .watermark_status(&world.account, "2026-12-12", 10)
            .await
            .as_deref(),
        Some("anomaly_hold")
    );
    assert_eq!(
        world
            .db
            .watermark_status(&world.account, "2026-12-12", 12)
            .await
            .as_deref(),
        Some("ok")
    );
    world.done().await;
}

#[tokio::test]
async fn a_later_pull_that_repeats_the_held_number_releases_the_hold_and_writes_it() {
    let Some(world) = world().await else { return };
    let db = &world.db;
    pull(
        &world,
        "spike",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "400")],
    )
    .await;

    pull(
        &world,
        "spike-again",
        "2026-12-12T11:50:00+07:00",
        vec![fact("ad-1", "2026-12-12", 10, "405")],
    )
    .await;

    assert_eq!(db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("405")));
    assert_eq!(
        db.watermark_status(&world.account, "2026-12-12", 10).await.as_deref(),
        Some("ok")
    );
    let stored = holds(db).await;
    assert_eq!(
        (stored.len(), stored[0].1.as_str(), stored[0].4),
        (1, "released", None),
        "an automatic release has no resolver"
    );
    assert_eq!(open_alerts(db).await, 0);
    world.done().await;
}

#[tokio::test]
async fn a_different_anomalous_number_keeps_the_hold_and_the_next_pull_is_compared_with_it() {
    let Some(world) = world().await else { return };
    let db = &world.db;
    pull(
        &world,
        "spike",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "400")],
    )
    .await;

    pull(
        &world,
        "bigger",
        "2026-12-12T11:40:00+07:00",
        vec![fact("ad-1", "2026-12-12", 10, "900")],
    )
    .await;
    assert_eq!(db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("100")));
    let stored = holds(db).await;
    assert_eq!(
        (stored.len(), dec(&stored[0].2)),
        (1, dec("900")),
        "one hold, now holding the latest reading"
    );

    pull(
        &world,
        "bigger-again",
        "2026-12-12T11:50:00+07:00",
        vec![fact("ad-1", "2026-12-12", 10, "900")],
    )
    .await;
    assert_eq!(db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("900")));
    assert_eq!(
        db.watermark_status(&world.account, "2026-12-12", 10).await.as_deref(),
        Some("ok")
    );
    world.done().await;
}

#[tokio::test]
async fn a_pull_back_to_normal_releases_the_hold_and_writes() {
    let Some(world) = world().await else { return };
    pull(
        &world,
        "spike",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "400")],
    )
    .await;

    pull(
        &world,
        "normal",
        "2026-12-12T11:45:00+07:00",
        vec![fact("ad-1", "2026-12-12", 10, "104")],
    )
    .await;

    assert_eq!(world.db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("104")));
    assert_eq!(
        world
            .db
            .watermark_status(&world.account, "2026-12-12", 10)
            .await
            .as_deref(),
        Some("ok")
    );
    assert_eq!(holds(&world.db).await[0].1, "released");
    assert_eq!(open_alerts(&world.db).await, 0);
    world.done().await;
}

async fn suspect_of(db: &TestDb, day: &str, hour: i16) -> Option<(bool, bool)> {
    sqlx::query_as(
        "SELECT suspect, suspect_checked_at IS NOT NULL FROM ingestion_watermarks \
         WHERE reporting_date = $1::date AND reporting_hour = $2 AND kind = 'delivery'",
    )
    .bind(day)
    .bind(hour)
    .fetch_optional(&db.pool)
    .await
    .unwrap()
}

// Regression: mark_suspect numbered its placeholders against another order than its binds, so the hours array landed
// where a date[] was cast and every write failed with "cannot cast type smallint[] to date[]".
#[tokio::test]
async fn an_hour_a_rule_fired_on_is_marked_suspect_and_a_later_clean_pull_clears_the_mark() {
    let Some(world) = world_with(false).await else { return };
    assert_eq!(
        suspect_of(&world.db, "2026-12-12", 10).await,
        Some((false, true)),
        "a write with no finding is checked and clean"
    );

    pull(
        &world,
        "spike",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "400")],
    )
    .await;
    assert_eq!(
        suspect_of(&world.db, "2026-12-12", 10).await,
        Some((true, true)),
        "a rule fired on the hour"
    );
    assert_eq!(
        world.db.spend_of("2026-12-12", 10, "ad-1").await,
        Some(dec("400")),
        "written, not held"
    );
    assert_eq!(open_alerts(&world.db).await, 1, "the finding still opens an alert");

    pull(
        &world,
        "normal",
        "2026-12-12T11:45:00+07:00",
        vec![fact("ad-1", "2026-12-12", 10, "104")],
    )
    .await;
    assert_eq!(
        suspect_of(&world.db, "2026-12-12", 10).await,
        Some((false, true)),
        "the later clean pull clears the mark"
    );
    world.done().await;
}

#[tokio::test]
async fn link_clicks_falling_more_than_eighty_percent_while_spend_flows_hold_a_finished_hour() {
    let Some(world) = world().await else { return };
    let mut broken = fact("ad-1", "2026-12-12", 10, "100");
    broken.link_clicks = 10;

    pull(&world, "tracking-broke", AFTER_HOUR_10, vec![broken.clone()]).await;

    assert_eq!(
        world
            .db
            .watermark_status(&world.account, "2026-12-12", 10)
            .await
            .as_deref(),
        Some("anomaly_hold")
    );
    assert_eq!(holds(&world.db).await[0].0, "LINK_CLICK_DROP");
    let stored: Option<i64> = sqlx::query_scalar(
        "SELECT link_clicks FROM fact_delivery_hourly WHERE reporting_hour = 10 AND reporting_date = '2026-12-12'",
    )
    .fetch_one(&world.db.pool)
    .await
    .unwrap();
    assert_eq!(stored, Some(100), "the fact keeps the earlier reading");

    // The same low number pulled while the hour is still running is only a partial hour: it is not judged.
    let other = world.db.seed_account("meta", "act_2", "USD", "Asia/Ho_Chi_Minh").await;
    seed_history(&world.writer, &other, "2026-12-08", 4, 10, "100").await;
    let running = batch(&other, "running", "2026-12-12T10:30:00+07:00", vec![broken]);
    world.writer.write_batch(&running, None).await.unwrap();
    assert_eq!(
        world.db.watermark_status(&other, "2026-12-12", 10).await.as_deref(),
        Some("ok")
    );
    world.done().await;
}

#[tokio::test]
async fn an_ad_account_with_fewer_than_three_synced_days_has_no_baseline_and_nothing_is_held() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_new", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    seed_history(&writer, &account, "2026-12-10", 2, 10, "100").await;

    let spike = batch(
        &account,
        "spike",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "5000")],
    );
    writer.write_batch(&spike, None).await.unwrap();

    assert_eq!(db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("5000")));
    assert!(holds(&db).await.is_empty());
    db.drop_database().await;
}

#[tokio::test]
async fn the_spend_of_a_held_hour_stays_out_of_the_average_of_later_days() {
    let Some(world) = world().await else { return };
    pull(
        &world,
        "spike",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "400")],
    )
    .await;
    let later = configured_writer_at(&world.db, "2026-12-13T12:00:00+07:00", true);

    // 2026-12-13: the average over the synced days 12-08..12-11 stays 100 because 12-12 is held, so 350 is a spike.
    let next_day = batch(
        &world.account,
        "next",
        "2026-12-13T11:30:00+07:00",
        vec![fact("ad-1", "2026-12-13", 10, "350")],
    );
    later.write_batch(&next_day, None).await.unwrap();

    assert_eq!(
        world
            .db
            .watermark_status(&world.account, "2026-12-13", 10)
            .await
            .as_deref(),
        Some("anomaly_hold")
    );
}

#[tokio::test]
async fn a_day_level_backfill_is_not_compared_with_the_usual_spend_of_hour_zero() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    seed_history(&writer, &account, "2026-12-04", 4, 0, "10").await;
    let mut day_row = fact("ad-1", "2026-12-08", 0, "500");
    day_row.hourly_unavailable = true;
    let mut daily = batch(&account, "daily", "2026-12-12T09:00:00+07:00", vec![day_row]);
    let mut value = serde_json::to_value(&daily.message).unwrap();
    value["hourly_unavailable"] = serde_json::json!(true);
    daily.message = serde_json::from_value(value).unwrap();

    writer.write_batch(&daily, None).await.unwrap();

    assert_eq!(db.spend_of("2026-12-08", 0, "ad-1").await, Some(dec("500")));
    assert_eq!(
        db.watermark_status(&account, "2026-12-08", 0).await.as_deref(),
        Some("ok")
    );
    assert!(holds(&db).await.is_empty());
    db.drop_database().await;
}

struct StubLoader {
    batch: NormalizedBatch,
    asked: Mutex<Vec<String>>,
}

#[async_trait]
impl HeldBatchLoader for StubLoader {
    async fn load(&self, message: &str) -> Result<NormalizedBatch, ProcessError> {
        self.asked.lock().unwrap().push(message.to_owned());
        Ok(self.batch.clone())
    }
}

#[tokio::test]
async fn a_hold_released_by_an_operator_writes_the_held_batch_from_its_stored_payload() {
    let Some(world) = world().await else { return };
    let db = &world.db;
    let held = batch(
        &world.account,
        "spike",
        AFTER_HOUR_10,
        vec![
            fact("ad-1", "2026-12-12", 10, "400"),
            fact("ad-1", "2026-12-12", 11, "777"),
        ],
    );
    world.writer.write_batch(&held, None).await.unwrap();
    // A newer pull settled hour 11 meanwhile; releasing hour 10 must not bring the old hour 11 back.
    pull(
        &world,
        "newer",
        "2026-12-12T11:55:00+07:00",
        vec![fact("ad-1", "2026-12-12", 11, "20")],
    )
    .await;
    let loader = StubLoader {
        batch: held.clone(),
        asked: Mutex::new(Vec::new()),
    };

    let before = world.writer.apply_released_holds(&loader).await.unwrap();
    assert_eq!((before.applied, before.failed), (0, 0), "nothing is released yet");
    assert!(loader.asked.lock().unwrap().is_empty());

    let operator = Uuid::from_u128(7);
    sqlx::query("UPDATE anomaly_holds SET status = 'released', resolved_at = now(), resolved_by = $1")
        .bind(operator)
        .execute(&db.pool)
        .await
        .unwrap();
    let report = world.writer.apply_released_holds(&loader).await.unwrap();

    assert_eq!((report.applied, report.failed), (1, 0));
    assert_eq!(
        db.spend_of("2026-12-12", 10, "ad-1").await,
        Some(dec("400")),
        "the operator accepted the number"
    );
    assert_eq!(
        db.spend_of("2026-12-12", 11, "ad-1").await,
        Some(dec("20")),
        "other hours of the payload are left alone"
    );
    assert_eq!(
        db.watermark_status(&world.account, "2026-12-12", 10).await.as_deref(),
        Some("ok")
    );
    assert_eq!(open_alerts(db).await, 0);
    let stored = holds(db).await;
    assert_eq!(
        (stored.len(), stored[0].1.as_str(), stored[0].4),
        (1, "released", Some(operator))
    );

    let asked = loader.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 1);
    let message: contracts::ingest_raw_v1::IngestRaw =
        contracts::runtime::from_value_located(serde_json::from_str(&asked[0]).unwrap())
            .expect("a contract-valid message");
    assert_eq!(message.r2_key.as_str(), held.message.r2_key.as_str());
    assert_eq!(message.sha256.as_str(), held.message.sha256.as_str());
    assert_eq!(message.account_id.as_str(), "act_1");
    assert_eq!(
        message
            .fetched_at
            .as_str()
            .parse::<chrono::DateTime<chrono::Utc>>()
            .unwrap(),
        at(AFTER_HOUR_10)
    );

    let again = world.writer.apply_released_holds(&loader).await.unwrap();
    assert_eq!(again.applied, 0, "a released and applied hold is done");

    // The accepted number is not held again when the platform keeps reporting it.
    pull(
        &world,
        "still-400",
        "2026-12-12T11:58:00+07:00",
        vec![fact("ad-1", "2026-12-12", 10, "402")],
    )
    .await;
    assert_eq!(db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("402")));
    assert_eq!(holds(db).await.len(), 1);
    world.done().await;
}

#[tokio::test]
async fn a_hold_that_is_still_open_is_not_applied() {
    let Some(world) = world().await else { return };
    let held = batch(
        &world.account,
        "spike",
        AFTER_HOUR_10,
        vec![fact("ad-1", "2026-12-12", 10, "400")],
    );
    world.writer.write_batch(&held, None).await.unwrap();
    let loader = StubLoader {
        batch: held,
        asked: Mutex::new(Vec::new()),
    };

    let report = world.writer.apply_released_holds(&loader).await.unwrap();

    assert_eq!(report.applied, 0);
    assert!(loader.asked.lock().unwrap().is_empty());
    assert_eq!(world.db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("100")));
    world.done().await;
}

// (last sync, last check by the rules) of an hour, both as UTC+7 clock times.
async fn times_of(db: &TestDb, day: &str, hour: i16) -> (String, String) {
    sqlx::query_as(
        "SELECT to_char(last_synced_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD HH24:MI'), \
                to_char(suspect_checked_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD HH24:MI') \
         FROM ingestion_watermarks WHERE reporting_date = $1::date AND reporting_hour = $2 AND kind = 'delivery'",
    )
    .bind(day)
    .bind(hour)
    .fetch_one(&db.pool)
    .await
    .unwrap()
}

fn times(synced: &str, checked: &str) -> (String, String) {
    (synced.to_owned(), checked.to_owned())
}

#[tokio::test]
async fn an_hour_that_repeats_what_is_stored_is_stamped_without_being_judged_again_for_a_day() {
    let Some(world) = world_with(false).await else { return };
    let same = || vec![fact("ad-1", "2026-12-12", 10, "100")];

    // world() read the hour at 10:20, while it was running, so the first pull after its end judges it.
    pull(&world, "ended", AFTER_HOUR_10, same()).await;
    assert_eq!(
        times_of(&world.db, "2026-12-12", 10).await,
        times("12 11:30", "12 11:30")
    );

    let repeated = batch(&world.account, "repeated", "2026-12-12T11:45:00+07:00", same());
    let report = world.writer.write_batch(&repeated, None).await.unwrap();
    assert_eq!((report.inserted, report.updated, report.unchanged), (0, 0, 1));
    assert_eq!(
        times_of(&world.db, "2026-12-12", 10).await,
        times("12 11:45", "12 11:30"),
        "the sync time moves, the rules did not look again"
    );
    let r2_key: String = sqlx::query_scalar(
        "SELECT r2_key FROM ingestion_watermarks WHERE reporting_date = '2026-12-12' AND reporting_hour = 10",
    )
    .fetch_one(&world.db.pool)
    .await
    .unwrap();
    assert_eq!(r2_key, repeated.message.r2_key.as_str());

    pull(&world, "next-day", "2026-12-13T11:31:00+07:00", same()).await;
    assert_eq!(
        times_of(&world.db, "2026-12-12", 10).await,
        times("13 11:31", "13 11:31"),
        "the baseline may have moved in a day"
    );
    world.done().await;
}

#[tokio::test]
async fn a_changed_hour_is_judged_and_written_next_to_a_repeated_one() {
    let Some(world) = world_with(false).await else { return };
    let rows = |spend: &str| {
        vec![
            fact("ad-1", "2026-12-12", 9, "50"),
            fact("ad-1", "2026-12-12", 10, spend),
        ]
    };
    pull(&world, "ended", AFTER_HOUR_10, rows("100")).await;

    pull(&world, "spike", "2026-12-12T11:45:00+07:00", rows("400")).await;

    assert_eq!(
        times_of(&world.db, "2026-12-12", 9).await,
        times("12 11:45", "12 11:30")
    );
    assert_eq!(
        times_of(&world.db, "2026-12-12", 10).await,
        times("12 11:45", "12 11:45")
    );
    assert_eq!(world.db.spend_of("2026-12-12", 9, "ad-1").await, Some(dec("50")));
    assert_eq!(world.db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("400")));
    assert_eq!(suspect_of(&world.db, "2026-12-12", 10).await, Some((true, true)));

    // Repeating the suspicious number is still a reading to judge: it is what confirms the number and ends the hold.
    pull(&world, "spike-again", "2026-12-12T11:55:00+07:00", rows("400")).await;
    assert_eq!(
        times_of(&world.db, "2026-12-12", 10).await,
        times("12 11:55", "12 11:55")
    );
    assert_eq!(open_alerts(&world.db).await, 0);
    world.done().await;
}

#[tokio::test]
async fn low_link_clicks_read_during_the_hour_are_judged_once_the_hour_has_ended_with_the_same_numbers() {
    let Some(world) = world_with(false).await else { return };
    let mut broken = fact("ad-1", "2026-12-12", 10, "100");
    broken.link_clicks = 10;

    pull(&world, "running", "2026-12-12T10:40:00+07:00", vec![broken.clone()]).await;
    assert_eq!(suspect_of(&world.db, "2026-12-12", 10).await, Some((false, true)));

    pull(&world, "ended", AFTER_HOUR_10, vec![broken]).await;
    assert_eq!(suspect_of(&world.db, "2026-12-12", 10).await, Some((true, true)));
    assert_eq!(holds(&world.db).await[0].0, "LINK_CLICK_DROP");
    world.done().await;
}
