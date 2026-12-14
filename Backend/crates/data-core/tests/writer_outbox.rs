// The event outbox: events are stored with the change that caused them and relayed to the Redis Stream events after the
// commit, so a Redis outage delays an event and never loses it.

mod writer_support;

use std::sync::Arc;

use data_core::writer::outbox::{EventPublisher, MemoryEventPublisher, OutboxRelay, RedisEventPublisher};
use redis::AsyncCommands;
use redis::streams::StreamRangeReply;
use writer_support::*;

async fn queue(db: &TestDb, count: usize) {
    for index in 0..count {
        sqlx::query(
            "INSERT INTO event_outbox (event_id, event_type, payload) VALUES (gen_random_uuid(), 'spend.revised', $1)",
        )
        .bind(serde_json::json!({ "n": index }))
        .execute(&db.pool)
        .await
        .unwrap();
    }
}

async fn pending(db: &TestDb) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM event_outbox WHERE published_at IS NULL")
        .fetch_one(&db.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn pending_events_are_published_in_order_and_marked() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    queue(&db, 3).await;
    let publisher = Arc::new(MemoryEventPublisher::default());
    let relay = OutboxRelay::new(db.pool.clone(), publisher.clone());

    let first = relay.drain_once().await.unwrap();
    assert_eq!((first.published, first.stalled), (3, false));
    let sent: Vec<serde_json::Value> = publisher
        .sent()
        .iter()
        .map(|text| serde_json::from_str(text).unwrap())
        .collect();
    assert_eq!(
        sent.iter()
            .map(|value| value["n"].as_i64().unwrap())
            .collect::<Vec<_>>(),
        vec![0, 1, 2]
    );
    assert_eq!(pending(&db).await, 0);

    let second = relay.drain_once().await.unwrap();
    assert_eq!(second.published, 0);
    assert_eq!(
        publisher.sent().len(),
        3,
        "an event that was marked is never sent again"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_publisher_failure_keeps_the_rest_pending_and_loses_nothing() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    queue(&db, 3).await;
    let publisher = Arc::new(MemoryEventPublisher::failing_after(1));
    let relay = OutboxRelay::new(db.pool.clone(), publisher.clone());

    let stalled = relay.drain_once().await.unwrap();
    assert_eq!((stalled.published, stalled.stalled), (1, true));
    assert_eq!(pending(&db).await, 2);

    publisher.recover();
    let recovered = relay.drain_once().await.unwrap();
    assert_eq!((recovered.published, recovered.stalled), (2, false));
    assert_eq!(pending(&db).await, 0);
    assert_eq!(publisher.sent().len(), 3);
    db.drop_database().await;
}

#[tokio::test]
async fn batches_are_cut_at_the_configured_size() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    queue(&db, 5).await;
    let publisher = Arc::new(MemoryEventPublisher::default());
    let relay = OutboxRelay::new(db.pool.clone(), publisher.clone()).with_batch_size(2);

    assert_eq!(relay.drain_once().await.unwrap().published, 2);
    assert_eq!(pending(&db).await, 3);
    db.drop_database().await;
}

#[tokio::test]
async fn events_reach_a_redis_stream_as_json_in_the_payload_field() {
    let (Some(database), Some(redis_url)) = (database_url(), redis_url()) else {
        return;
    };
    let db = TestDb::create(&database, 2).await;
    let stream = unique("events_it");
    let event = serde_json::json!({
        "schema_version": 1,
        "type": "spend.revised",
        "event_id": "0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c6d",
        "occurred_at": "2026-12-13T03:10:00Z",
        "reporting_date": "2026-12-08",
        "ad_account_id": "3eb19f4b-6a5d-4c8e-8faa-4b5c6d7e8f90",
        "platform_code": "meta",
        "old_spend_usd": "100.0000",
        "new_spend_usd": "112.5000",
        "app_ids": [],
    });
    sqlx::query("INSERT INTO event_outbox (event_id, event_type, payload) VALUES ($1::uuid, 'spend.revised', $2)")
        .bind("0b8f6c1e-3d2a-4f5b-9c7d-1e2f3a4b5c6d")
        .bind(&event)
        .execute(&db.pool)
        .await
        .unwrap();
    let publisher: Arc<dyn EventPublisher> = Arc::new(RedisEventPublisher::connect(&redis_url, &stream).await.unwrap());

    OutboxRelay::new(db.pool.clone(), publisher).drain_once().await.unwrap();

    let client = redis::Client::open(redis_url.as_str()).unwrap();
    let mut connection = client.get_multiplexed_async_connection().await.unwrap();
    let entries: StreamRangeReply = connection.xrange_all(&stream).await.unwrap();
    assert_eq!(entries.ids.len(), 1);
    let payload: String = entries.ids[0].get("payload").expect("payload field");
    let parsed: contracts::events_v1::Event = serde_json::from_str(&payload).expect("events.v1 message");
    assert!(matches!(parsed, contracts::events_v1::Event::SpendRevised(_)));
    let _: () = connection.del(&stream).await.unwrap();
    db.drop_database().await;
}
