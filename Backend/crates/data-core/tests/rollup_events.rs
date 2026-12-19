// spend.revised and the events consumer against a real Postgres. The first test runs the whole chain: the writer
// stores a revised Spend, announces it in the outbox, and the rollup takes the event from there.

mod rollup_support;
mod writer_support;

use std::sync::Arc;
use std::time::Duration;

use contracts::events_v1::Event;
use data_core::ingest::consumer::ConsumerSettings;
use data_core::ingest::memory_bus::MemoryBus;
use data_core::rollup::EventConsumer;
use rollup_support::*;
use writer_support::*;

const STORE_ID: &str = "com.example.puzzle";

#[tokio::test]
async fn a_revised_spend_is_rolled_up_at_once_and_clears_the_cache_of_its_app() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app(STORE_ID, "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let writer = writer_at(&db, NOW);
    writer
        .write_batch(
            &batch(
                &account,
                "p1",
                "2026-12-13T09:50:00+07:00",
                vec![fact("ad-1", "2026-12-12", 10, "60")],
            ),
            None,
        )
        .await
        .unwrap();
    let (rollup, cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    let before = cache.generation(STORE_ID);

    writer
        .write_batch(
            &batch(
                &account,
                "p2",
                "2026-12-14T09:50:00+07:00",
                vec![fact("ad-1", "2026-12-12", 10, "75")],
            ),
            None,
        )
        .await
        .unwrap();
    let announced = outbox_events(&db).await;
    assert_eq!(announced.len(), 1, "the writer logged the revision and announced it");
    let Event::SpendRevised(revised) = &announced[0] else {
        panic!("expected spend.revised, got {:?}", announced[0]);
    };
    assert_eq!(
        hourly_spend(&db).await[0].3,
        dec("60"),
        "the rollup has not seen the revision yet"
    );

    let report = rollup.handle_event(&announced[0]).await.unwrap();

    assert_eq!(hourly_spend(&db).await[0].3, dec("75"));
    assert_eq!(campaign_days(&db).await[0].spend_usd, dec("75"));
    assert_eq!(report.app_hourly.written, 1);
    assert_eq!(revised.app_ids.len(), 1);
    assert_eq!(cache.generation(STORE_ID), before + 1);
    assert!(report.invalidated_store_ids.contains(STORE_ID));
    db.drop_database().await;
}

fn settings() -> ConsumerSettings {
    ConsumerSettings {
        batch_size: 10,
        block: Duration::from_millis(1),
        claim_min_idle: Duration::from_millis(1),
        max_deliveries: 3,
        ..ConsumerSettings::default()
    }
}

fn payload(event: &Event) -> String {
    serde_json::to_string(event).unwrap()
}

#[tokio::test]
async fn the_consumer_applies_events_acknowledges_them_and_sorts_out_the_ones_it_cannot_use() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_vnd", "VND", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app(STORE_ID, "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    writer_at(&db, NOW)
        .write_batch(
            &batch(
                &account,
                "p1",
                "2026-12-13T09:50:00+07:00",
                vec![provisional(priced(
                    "ad-1",
                    "camp-1",
                    "2026-12-12",
                    10,
                    "VND",
                    "1270000",
                    "25400",
                ))],
            ),
            None,
        )
        .await
        .unwrap();
    let (rollup, cache) = rollup(&db);
    let rollup = Arc::new(rollup);
    rollup.refresh_changed().await.unwrap();
    seed_fx(&db, "2026-12-12", "VND", "25420", false).await;
    let bus = Arc::new(MemoryBus::new());
    let consumer = EventConsumer::new(bus.clone(), rollup.clone(), settings());

    bus.push(&payload(&fx_updated("2026-12-12", "VND", "25420", "vietcombank")));
    bus.push(&payload(&cohort_completed(app)));
    bus.push("{\"type\": \"fx.updated\"}");
    bus.push_fields(Default::default());
    let stats = consumer.tick().await.unwrap();

    assert_eq!(
        (stats.read, stats.acked, stats.dead_lettered, stats.left_pending),
        (4, 2, 2, 0)
    );
    assert_eq!(hourly_spend(&db).await[0].3, dec("49.9607"));
    assert_eq!(cache.generation(STORE_ID), 2, "the first refresh and the FX event");
    let dead = bus.dead_letters();
    assert_eq!(
        dead.iter().map(|(_, letter)| letter.code).collect::<Vec<_>>(),
        vec!["malformed_message", "malformed_message"]
    );
    db.drop_database().await;
}

#[tokio::test]
async fn an_event_the_cache_could_not_take_stays_pending_and_is_applied_on_the_next_delivery() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app(STORE_ID, "android").await;
    db.seed_campaign(&account, "camp-1", None).await;
    writer_at(&db, NOW)
        .write_batch(
            &batch(
                &account,
                "p1",
                "2026-12-13T09:50:00+07:00",
                vec![fact("ad-1", "2026-12-12", 10, "60")],
            ),
            None,
        )
        .await
        .unwrap();
    let (rollup, cache) = rollup(&db);
    let rollup = Arc::new(rollup);
    rollup.refresh_changed().await.unwrap();
    assign_app(&db, "camp-1", Some(app)).await;
    let campaign = campaign_id(&db, "camp-1").await;
    let bus = Arc::new(MemoryBus::new());
    let consumer = EventConsumer::new(bus.clone(), rollup.clone(), settings());
    bus.push(&payload(&mapping_changed(campaign, None, Some(app))));

    cache.set_failing(true);
    let first = consumer.tick().await.unwrap();

    assert_eq!((first.acked, first.left_pending), (0, 1));
    assert_eq!(
        hourly_spend(&db).await.len(),
        1,
        "the rows were written before the cache failed"
    );
    assert_eq!(cache.generation(STORE_ID), 0);

    cache.set_failing(false);
    bus.make_pending_idle();
    let second = consumer.tick().await.unwrap();

    assert_eq!((second.claimed, second.acked, second.left_pending), (1, 1, 0));
    assert_eq!(cache.generation(STORE_ID), 1, "the redelivery cleared the cache");
    assert_eq!(hourly_spend(&db).await.len(), 1);
    db.drop_database().await;
}

#[tokio::test]
async fn an_event_that_keeps_failing_is_dead_lettered_after_the_delivery_limit() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let app = db.seed_app(STORE_ID, "android").await;
    let (rollup, cache) = rollup(&db);
    let rollup = Arc::new(rollup);
    let bus = Arc::new(MemoryBus::new());
    let consumer = EventConsumer::new(bus.clone(), rollup, settings());
    bus.push(&payload(&mapping_changed(
        sqlx::types::Uuid::from_u128(7),
        None,
        Some(app),
    )));
    cache.set_failing(true);

    for _ in 0..4 {
        consumer.tick().await.unwrap();
        bus.make_pending_idle();
    }

    let dead = bus.dead_letters();
    assert_eq!(dead.len(), 1);
    assert_eq!(dead[0].1.code, "max_deliveries_exceeded");
    assert!(bus.pending_ids().is_empty());
    db.drop_database().await;
}
