// The unallocated row of a TikTok Campaign against a real Postgres: it stands while TikTok reports Spend no ad has, and
// goes to zero once a later payload of the same hour no longer carries it.

mod writer_support;

use data_core::ingest::account::AccountContext;
use data_core::ingest::rows::{DeliveryFact, NormalizedBatch};
use writer_support::*;

const NOW: &str = "2026-12-14T10:00:00+07:00";
const DAY: &str = "2026-12-12";
const REST: &str = "unallocated:camp-1";

fn row(ad: &str, hour: u8, spend: &str) -> DeliveryFact {
    let mut row = fact(ad, DAY, hour, spend);
    row.platform_code = "tiktok".to_owned();
    row
}

fn pull(account: &AccountContext, tag: &str, minute: u8, hours: &[u8], rows: Vec<DeliveryFact>) -> NormalizedBatch {
    let fetched_at = format!("2026-12-13T09:{minute:02}:00+07:00");
    with_hours(batch(account, tag, &fetched_at, rows), DAY, hours)
}

#[tokio::test]
async fn a_rest_the_ads_took_over_goes_to_zero_and_is_not_counted_twice() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("tiktok", "9900", "USD", "Asia/Ho_Chi_Minh").await;
    let other = db.seed_account("tiktok", "9901", "USD", "Asia/Ho_Chi_Minh").await;
    db.seed_campaign(&account, "camp-1", None).await;
    db.seed_campaign(&other, "camp-2", None).await;
    let writer = writer_at(&db, NOW);

    let mut foreign = row("unallocated:camp-2", 10, "7");
    foreign.campaign_external_id = "camp-2".to_owned();
    let seeded = pull(&other, "other", 0, &[10], vec![foreign]);
    writer.write_batch(&seeded, None).await.unwrap();
    let first = vec![row("ad-1", 10, "1"), row(REST, 10, "5"), row(REST, 11, "4")];
    writer
        .write_batch(&pull(&account, "p1", 1, &[10, 11], first), None)
        .await
        .unwrap();
    assert_eq!(db.spend_of(DAY, 10, REST).await, Some(dec("5")));

    let caught_up = || vec![row("ad-1", 10, "6")];
    let report = writer
        .write_batch(&pull(&account, "p2", 2, &[10], caught_up()), None)
        .await
        .unwrap();
    assert_eq!((report.inserted, report.updated, report.unchanged), (0, 2, 0));
    assert_eq!(db.spend_of(DAY, 10, "ad-1").await, Some(dec("6")));
    assert_eq!(db.spend_of(DAY, 10, REST).await, Some(dec("0")));
    assert_eq!(
        db.spend_of(DAY, 11, REST).await,
        Some(dec("4")),
        "an hour the payload does not cover"
    );
    assert_eq!(
        db.spend_of(DAY, 10, "unallocated:camp-2").await,
        Some(dec("7")),
        "another account"
    );
    assert_eq!(report.revisions, 0, "the Spend of the day did not move");

    let again = writer
        .write_batch(&pull(&account, "p3", 3, &[10], caught_up()), None)
        .await
        .unwrap();
    assert_eq!((again.updated, again.unchanged), (0, 1), "a zero row is left alone");
    db.drop_database().await;
}

#[tokio::test]
async fn an_older_payload_does_not_clear_a_newer_rest() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("tiktok", "9900", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    let newer = pull(&account, "p2", 2, &[10], vec![row("ad-1", 10, "1"), row(REST, 10, "5")]);
    writer.write_batch(&newer, None).await.unwrap();

    let older = pull(&account, "p1", 1, &[10], vec![row("ad-1", 10, "1")]);
    let report = writer.write_batch(&older, None).await.unwrap();

    assert_eq!(report.skipped_slots, 1);
    assert_eq!(db.spend_of(DAY, 10, REST).await, Some(dec("5")));
    db.drop_database().await;
}
