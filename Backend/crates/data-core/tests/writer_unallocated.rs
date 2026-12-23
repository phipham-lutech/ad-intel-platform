// The unallocated row of a TikTok Campaign against a real Postgres: it stands while TikTok reports Spend no ad has, and
// goes to zero once a later payload of the same hour no longer carries it. Stored ads TikTok stopped listing are taken
// off it, because the Campaign total still holds them.

mod writer_support;

use data_core::ingest::account::AccountContext;
use data_core::ingest::rows::{DeliveryFact, NormalizedBatch};
use rust_decimal::Decimal;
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

async fn total_of(db: &TestDb, hour: i16) -> Decimal {
    sqlx::query_scalar(
        "SELECT coalesce(sum(spend_usd), 0) FROM fact_delivery_hourly WHERE reporting_date = $1 AND reporting_hour = $2",
    )
    .bind(date(DAY))
    .bind(hour)
    .fetch_one(&db.pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn a_stored_ad_tiktok_stopped_listing_is_taken_off_the_rest() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("tiktok", "9900", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    let mut other_campaign = row("ad-9", 10, "2");
    other_campaign.campaign_external_id = "camp-2".to_owned();
    let first = vec![
        row("ad-1", 10, "1"),
        row("ad-2", 10, "3"),
        row("ad-2", 11, "8"),
        other_campaign,
    ];
    writer
        .write_batch(&pull(&account, "p1", 1, &[10, 11], first), None)
        .await
        .unwrap();

    // The Campaign spent 9 in hour 10: ad-1 has 1, and the puller leaves 8 because it no longer sees ad-2.
    let without_ad_2 = || vec![row("ad-1", 10, "1"), row(REST, 10, "8")];
    let report = writer
        .write_batch(&pull(&account, "p2", 2, &[10], without_ad_2()), None)
        .await
        .unwrap();
    assert_eq!(report.inserted, 1);
    assert_eq!(
        db.spend_of(DAY, 10, "ad-2").await,
        Some(dec("3")),
        "the ad keeps its row"
    );
    assert_eq!(
        db.spend_of(DAY, 10, REST).await,
        Some(dec("5")),
        "only ad-2 in this hour comes off, not hour 11 or camp-2"
    );
    assert_eq!(total_of(&db, 10).await, dec("11"), "9 of camp-1 and 2 of camp-2");

    let again = writer
        .write_batch(&pull(&account, "p3", 3, &[10], without_ad_2()), None)
        .await
        .unwrap();
    assert_eq!((again.inserted, again.updated, again.unchanged), (0, 0, 2));

    let listed_again = vec![row("ad-1", 10, "1"), row("ad-2", 10, "4"), row(REST, 10, "4")];
    writer
        .write_batch(&pull(&account, "p4", 4, &[10], listed_again), None)
        .await
        .unwrap();
    assert_eq!(
        db.spend_of(DAY, 10, REST).await,
        Some(dec("4")),
        "a listed ad is not taken off"
    );
    assert_eq!(total_of(&db, 10).await, dec("11"));
    db.drop_database().await;
}

#[tokio::test]
async fn the_rest_never_goes_below_zero_and_keeps_its_fx_rate() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("tiktok", "9900", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    let converted = |ad: &str, hour: u8, original: &str, usd: &str| {
        let mut row = row(ad, hour, original);
        row.fx_rate_applied = dec("2");
        row.spend_usd = dec(usd);
        row.hook_views = None;
        row.video_plays = Some(if ad == REST { 10 } else { 4 });
        row
    };
    let first = vec![converted("ad-2", 10, "3", "1.5"), converted("ad-2", 11, "3", "1.5")];
    writer
        .write_batch(&pull(&account, "p1", 1, &[10, 11], first), None)
        .await
        .unwrap();
    let second = vec![converted(REST, 10, "7", "3.5"), converted(REST, 11, "2", "1")];
    writer
        .write_batch(&pull(&account, "p2", 2, &[10, 11], second), None)
        .await
        .unwrap();

    assert_eq!(db.spend_of(DAY, 10, REST).await, Some(dec("2")));
    assert_eq!(db.spend_of(DAY, 11, REST).await, Some(dec("0")));
    let views: Vec<(Option<i64>, Option<i64>)> = sqlx::query_as(
        "SELECT f.hook_views::bigint, f.video_plays::bigint FROM fact_delivery_hourly f JOIN ads a ON a.id = f.ad_id \
         WHERE a.external_id = $1",
    )
    .bind(REST)
    .fetch_all(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        views,
        vec![(None, Some(6)); 2],
        "a metric TikTok does not report stays unknown"
    );
    db.drop_database().await;
}
