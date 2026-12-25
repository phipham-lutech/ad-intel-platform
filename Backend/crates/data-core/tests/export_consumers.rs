// The cost-consumer command against a real Postgres: an issued key works on the daily route within its IPs and Store
// IDs only, a revoked key is refused, and nothing readable is stored or listed.

mod export_support;
mod writer_support;

use base64::{Engine as _, engine::general_purpose::STANDARD};
use data_core::http::export::SecretKey;
use data_core::http::export::consumers::{self, ConsumerCommand, IssuedKey, NewConsumer};
use export_support::*;
use writer_support::*;

const TEAM: &str = "bi-team";

fn key() -> SecretKey {
    SecretKey::from_base64(&STANDARD.encode(KEY_BYTES)).unwrap()
}

fn team(name: &str, stores: &[&str]) -> NewConsumer {
    NewConsumer {
        name: name.to_owned(),
        networks: vec!["203.0.113.10/32".parse().unwrap()],
        store_ids: stores.iter().map(|value| (*value).to_owned()).collect(),
    }
}

async fn call(db: &TestDb, issued: &IssuedKey, store: &str, ip: &str) -> Reply {
    let query = format!("package_id={store}&from=2026-12-01&to=2026-12-12");
    let secret = issued.signing_secret.as_bytes();
    send(
        &router(db),
        signed(DAILY_PATH, &query, &query, &issued.api_key, secret, now(), ip),
    )
    .await
}

#[tokio::test]
async fn an_issued_key_works_until_it_is_revoked() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let issued = consumers::create(&db.pool, &key(), &team(TEAM, &[STORE]))
        .await
        .unwrap();

    assert_eq!(call(db, &issued, STORE, ALLOWED_IP).await.status, 200);
    assert_eq!(code(&call(db, &issued, STORE, "203.0.113.11").await), "IP_NOT_ALLOWED");
    assert_eq!(call(db, &issued, OTHER_STORE, ALLOWED_IP).await.status, 403);

    consumers::revoke(&db.pool, TEAM).await.unwrap();

    assert_eq!(call(db, &issued, STORE, ALLOWED_IP).await.status, 401);
    assert!(consumers::revoke(&db.pool, TEAM).await.unwrap_err().contains(TEAM));
    let rows = consumers::list(&db.pool).await.unwrap();
    let status = |name: &str| rows.iter().find(|row| row.name == name).unwrap().status.clone();
    assert_eq!(status(TEAM), "revoked");
    assert_eq!(status("finance"), "active");
    seed.db.drop_database().await;
}

#[tokio::test]
async fn an_unknown_store_or_a_taken_name_creates_nothing() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;

    let unknown = consumers::create(&db.pool, &key(), &team(TEAM, &[STORE, "com.typo"])).await;
    let taken = consumers::create(&db.pool, &key(), &team("finance", &[STORE])).await;

    let message = unknown.err().unwrap();
    assert!(message.contains("com.typo") && !message.contains(STORE), "{message}");
    assert!(taken.err().unwrap().contains("already exists"));
    assert_eq!(db.count("cost_consumers").await, 1);
    seed.db.drop_database().await;
}

#[tokio::test]
async fn the_secrets_are_neither_stored_nor_listed_in_plain_form() {
    let Some(url) = database_url() else { return };
    let seed = seed(&url).await;
    let db = &seed.db;
    let issued = consumers::create(&db.pool, &key(), &team(TEAM, &[STORE]))
        .await
        .unwrap();

    let stored: String = sqlx::query_scalar("SELECT row_to_json(c)::text FROM cost_consumers c WHERE name = $1")
        .bind(TEAM)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    let listed = format!("{:?}", consumers::list(&db.pool).await.unwrap());

    for text in [stored, listed] {
        assert!(text.contains(&issued.api_key[..9]));
        assert!(!text.contains(&issued.api_key));
        assert!(!text.contains(&issued.signing_secret));
    }
    seed.db.drop_database().await;
}

#[tokio::test]
async fn creating_needs_the_secret_key() {
    let Some(url) = database_url() else { return };

    let created = consumers::run(&url, None, ConsumerCommand::Create(team(TEAM, &[STORE]))).await;

    assert!(created.unwrap_err().contains("EXPORT_SECRET_KEY"));
}
