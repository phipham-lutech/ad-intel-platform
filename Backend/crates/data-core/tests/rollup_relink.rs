// A Creative link that moves after its facts were rolled up: agg_creative_daily follows it on the next pass, and the
// repair routine rebuilds the rows that went stale before link changes were queued.

mod rollup_support;
mod writer_support;

use chrono::Duration;
use data_core::rollup::{Rollup, RollupConfig};
use rollup_support::*;
use sqlx::types::Uuid;
use writer_support::*;

const TWO_DAYS_OF_SPEND: [(&str, &str, &str); 3] = [
    ("ad-1", "2026-12-11", "30"),
    ("ad-1", "2026-12-12", "60"),
    ("ad-2", "2026-12-12", "40"),
];

// Facts of ad-1 and ad-2 on two days, rolled up once while no Creative is linked.
async fn seeded() -> Option<(TestDb, data_core::ingest::account::AccountContext, Rollup)> {
    let url = database_url()?;
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let rows = TWO_DAYS_OF_SPEND
        .iter()
        .map(|(ad, day, spend)| fact(ad, day, 10, spend))
        .collect();
    writer_at(&db, NOW)
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    // No overlap: a pass must not read the same facts again, so only the queue can bring the links in.
    let config = RollupConfig {
        overlap: Duration::zero(),
        ..RollupConfig::default()
    };
    let (rollup, _cache) = rollup_with(&db, config);
    rollup.refresh_changed().await.unwrap();
    assert!(creative_days(&db).await.is_empty());
    Some((db, account, rollup))
}

fn spend_by_creative(
    rows: &[(String, String, String, String, rust_decimal::Decimal)],
) -> Vec<(String, String, String)> {
    rows.iter()
        .map(|(day, creative, _, _, spend)| (day.clone(), creative.clone(), spend.normalize().to_string()))
        .collect()
}

async fn queued(db: &TestDb) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM rollup_creative_relinks")
        .fetch_one(&db.pool)
        .await
        .unwrap()
}

async fn creative_named(db: &TestDb, name: &str) -> Uuid {
    sqlx::query_scalar("INSERT INTO creatives (display_name) VALUES ($1) RETURNING id")
        .bind(name)
        .fetch_one(&db.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_creative_linked_after_the_facts_were_rolled_up_gets_all_its_days() {
    let Some((db, account, rollup)) = seeded().await else {
        return;
    };

    link_creative(&db, &account, "ad-1", "Hook A").await;
    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!(report.creative_daily.written, 2);
    assert_eq!(
        spend_by_creative(&creative_days(&db).await),
        vec![
            ("2026-12-11".to_owned(), "Hook A".to_owned(), "30".to_owned()),
            ("2026-12-12".to_owned(), "Hook A".to_owned(), "60".to_owned()),
        ]
    );
    assert_eq!(queued(&db).await, 0, "the pass takes what it recomputed off the queue");
    let again = rollup.refresh_changed().await.unwrap();
    assert_eq!(again.rows_changed(), 0);
    db.drop_database().await;
}

#[tokio::test]
async fn re_linking_a_platform_media_moves_its_days_from_the_old_creative_to_the_new_one() {
    let Some((db, account, rollup)) = seeded().await else {
        return;
    };
    link_creative(&db, &account, "ad-1", "Hook A").await;
    rollup.refresh_changed().await.unwrap();
    let hook_b = creative_named(&db, "Hook B").await;

    sqlx::query("UPDATE platform_media SET creative_id = $1 WHERE external_ref = 'media-ad-1'")
        .bind(hook_b)
        .execute(&db.pool)
        .await
        .unwrap();
    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!(report.creative_daily.removed, 2, "Hook A loses both days");
    assert_eq!(
        spend_by_creative(&creative_days(&db).await),
        vec![
            ("2026-12-11".to_owned(), "Hook B".to_owned(), "30".to_owned()),
            ("2026-12-12".to_owned(), "Hook B".to_owned(), "60".to_owned()),
        ]
    );
    db.drop_database().await;
}

#[tokio::test]
async fn merging_two_creatives_and_deleting_the_emptied_one_in_one_transaction_moves_its_days() {
    let Some((db, account, rollup)) = seeded().await else {
        return;
    };
    let hook_a = link_creative(&db, &account, "ad-1", "Hook A").await;
    link_creative(&db, &account, "ad-2", "Hook B").await;
    rollup.refresh_changed().await.unwrap();
    assert_eq!(creative_days(&db).await.len(), 3);

    // The way the API merges: move the media, then drop the Creative left without any, before any rollup pass.
    let mut tx = db.pool.begin().await.unwrap();
    sqlx::query("UPDATE platform_media SET creative_id = $1 WHERE external_ref = 'media-ad-2'")
        .bind(hook_a)
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("DELETE FROM creatives WHERE display_name = 'Hook B'")
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    rollup.refresh_changed().await.unwrap();

    assert_eq!(
        spend_by_creative(&creative_days(&db).await),
        vec![
            ("2026-12-11".to_owned(), "Hook A".to_owned(), "30".to_owned()),
            ("2026-12-12".to_owned(), "Hook A".to_owned(), "100".to_owned()),
        ]
    );
    db.drop_database().await;
}

#[tokio::test]
async fn deleting_a_creative_unlinks_its_media_and_removes_its_days() {
    let Some((db, account, rollup)) = seeded().await else {
        return;
    };
    link_creative(&db, &account, "ad-1", "Hook A").await;
    rollup.refresh_changed().await.unwrap();
    assert_eq!(creative_days(&db).await.len(), 2);

    sqlx::query("DELETE FROM creatives WHERE display_name = 'Hook A'")
        .execute(&db.pool)
        .await
        .unwrap();
    rollup.refresh_changed().await.unwrap();

    assert!(creative_days(&db).await.is_empty());
    db.drop_database().await;
}

#[tokio::test]
async fn pointing_an_ad_at_another_platform_media_moves_the_days_of_that_ad() {
    let Some((db, account, rollup)) = seeded().await else {
        return;
    };
    link_creative(&db, &account, "ad-1", "Hook A").await;
    link_creative(&db, &account, "ad-2", "Hook B").await;
    rollup.refresh_changed().await.unwrap();

    sqlx::query(
        "UPDATE ads SET platform_media_id = (SELECT id FROM platform_media WHERE external_ref = 'media-ad-2') \
         WHERE external_id = 'ad-1'",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    rollup.refresh_changed().await.unwrap();

    assert_eq!(
        spend_by_creative(&creative_days(&db).await),
        vec![
            ("2026-12-11".to_owned(), "Hook B".to_owned(), "30".to_owned()),
            ("2026-12-12".to_owned(), "Hook B".to_owned(), "100".to_owned()),
        ],
        "Hook A has no Ad left"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_link_that_changes_nothing_queues_nothing() {
    let Some((db, account, _rollup)) = seeded().await else {
        return;
    };
    let hook_a = link_creative(&db, &account, "ad-1", "Hook A").await;
    sqlx::query("DELETE FROM rollup_creative_relinks")
        .execute(&db.pool)
        .await
        .unwrap();

    sqlx::query("UPDATE platform_media SET creative_id = $1 WHERE external_ref = 'media-ad-1'")
        .bind(hook_a)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE ads SET platform_media_id = platform_media_id WHERE external_id = 'ad-1'")
        .execute(&db.pool)
        .await
        .unwrap();

    assert_eq!(queued(&db).await, 0);
    db.drop_database().await;
}

#[tokio::test]
async fn the_repair_rebuilds_rows_that_went_stale_before_links_were_queued_and_is_idempotent() {
    let Some((db, account, rollup)) = seeded().await else {
        return;
    };
    link_creative(&db, &account, "ad-1", "Hook A").await;
    link_creative(&db, &account, "ad-2", "Hook B").await;
    // The state of an old database: links set, nothing queued, no aggregate row.
    sqlx::query("DELETE FROM rollup_creative_relinks")
        .execute(&db.pool)
        .await
        .unwrap();
    assert!(creative_days(&db).await.is_empty());
    // An orphan row of a Creative that no longer has the day.
    let orphan = creative_named(&db, "Hook Z").await;
    sqlx::query(
        "INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd) \
         SELECT '2026-12-10', $1, 'meta', id, 'android', 5 FROM apps",
    )
    .bind(orphan)
    .execute(&db.pool)
    .await
    .unwrap();

    let bounds = rollup.creative_history_bounds().await.unwrap().unwrap();
    assert_eq!(
        (bounds.0.to_string(), bounds.1.to_string()),
        ("2026-12-10".to_owned(), "2026-12-12".to_owned())
    );
    let report = rollup.rebuild_creative_dates(bounds.0, bounds.1).await.unwrap();

    assert_eq!((report.creative_daily.written, report.creative_daily.removed), (3, 1));
    assert_eq!(
        spend_by_creative(&creative_days(&db).await),
        vec![
            ("2026-12-11".to_owned(), "Hook A".to_owned(), "30".to_owned()),
            ("2026-12-12".to_owned(), "Hook A".to_owned(), "60".to_owned()),
            ("2026-12-12".to_owned(), "Hook B".to_owned(), "40".to_owned()),
        ]
    );
    let again = rollup.rebuild_creative_dates(bounds.0, bounds.1).await.unwrap();
    assert_eq!(again.rows_changed(), 0, "a second run writes nothing");
    db.drop_database().await;
}

#[tokio::test]
async fn the_repair_touches_only_agg_creative_daily() {
    let Some((db, account, rollup)) = seeded().await else {
        return;
    };
    link_creative(&db, &account, "ad-1", "Hook A").await;
    let campaign_rows = hourly(&db).await;

    let report = rollup
        .rebuild_creative_dates("2026-12-01".parse().unwrap(), "2026-12-31".parse().unwrap())
        .await
        .unwrap();

    assert_eq!((report.app_hourly.total(), report.campaign_daily.total()), (0, 0));
    assert_eq!(report.creative_daily.written, 2);
    assert_eq!(hourly(&db).await, campaign_rows);
    db.drop_database().await;
}

async fn delivery_rows_read(db: &TestDb) -> i64 {
    sqlx::query("SELECT pg_stat_force_next_flush()")
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query_scalar(
        "SELECT sum(seq_tup_read + coalesce(idx_tup_fetch, 0))::bigint FROM pg_stat_user_tables \
         WHERE relname LIKE 'fact\\_delivery\\_hourly\\_p%'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap()
}

// Every rollup transaction waits for the same lock. A moved link that read the whole fact table held it for minutes in
// production, and the newest Reporting Date waited behind it. One connection, so its pg_stat counters can be flushed.
#[tokio::test]
async fn a_moved_link_reads_only_the_facts_of_its_own_ads() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 1).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let rows = TWO_DAYS_OF_SPEND
        .iter()
        .map(|(ad, day, spend)| fact(ad, day, 10, spend))
        .collect();
    writer_at(&db, NOW)
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    for statement in [
        "INSERT INTO ads (campaign_id, external_id, name, status) \
         SELECT campaign_id, 'other-' || n, name, status FROM ads, generate_series(1, 2000) AS n \
         WHERE external_id = 'ad-1'",
        "INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, os, \
           platform_code, spend_original, original_currency, fx_rate_applied, spend_usd) \
         SELECT f.reporting_date, h, o.id, f.campaign_id, f.app_id, f.os, f.platform_code, f.spend_original, \
                f.original_currency, f.fx_rate_applied, f.spend_usd \
         FROM fact_delivery_hourly f JOIN ads a ON a.id = f.ad_id AND a.external_id = 'ad-1' \
         JOIN ads o ON o.external_id LIKE 'other-%' CROSS JOIN generate_series(0, 9) AS h",
        "ANALYZE ads, fact_delivery_hourly",
    ] {
        sqlx::query(statement).execute(&db.pool).await.unwrap();
    }
    link_creative(&db, &account, "ad-1", "Hook A").await;
    let (rollup, _cache) = rollup(&db);
    let before = delivery_rows_read(&db).await;

    let report = rollup.refresh_relinked().await.unwrap();

    assert_eq!(report.creative_daily.written, 2);
    let read = delivery_rows_read(&db).await - before;
    assert!(read < 100, "read {read} fact rows to move the two of ad-1");
    db.drop_database().await;
}
