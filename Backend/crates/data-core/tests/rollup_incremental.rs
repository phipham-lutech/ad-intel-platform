// The incremental rollup against a real Postgres: facts the writer stored end up in the three rollup tables, only what
// changed is rewritten, and the pass remembers how far it got.

mod rollup_support;
mod writer_support;

use data_core::rollup::RollupConfig;
use rollup_support::*;
use writer_support::*;

#[tokio::test]
async fn facts_are_rolled_up_and_an_unmapped_campaign_stays_out_of_the_app_table() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    db.seed_campaign(&account, "camp-unmapped", None).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-2", "2026-12-12", 10, "5"),
        fact("ad-1", "2026-12-12", 11, "40"),
        in_campaign(fact("ad-3", "2026-12-12", 10, "7"), "camp-unmapped"),
    ];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup(&db);

    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!(report.app_hourly.written, 2);
    assert_eq!(
        hourly(&db).await,
        vec![
            HourlyRow {
                day: "2026-12-12".to_owned(),
                hour: 10,
                store_id: "com.example.puzzle".to_owned(),
                os: "android".to_owned(),
                platform: "meta".to_owned(),
                spend_usd: dec("65"),
                by_currency: serde_json::json!({"USD": "65"}),
                provisional: false,
                impressions: 2000,
                link_clicks: 200,
            },
            HourlyRow {
                day: "2026-12-12".to_owned(),
                hour: 11,
                store_id: "com.example.puzzle".to_owned(),
                os: "android".to_owned(),
                platform: "meta".to_owned(),
                spend_usd: dec("40"),
                by_currency: serde_json::json!({"USD": "40"}),
                provisional: false,
                impressions: 1000,
                link_clicks: 100,
            },
        ],
        "the unmapped campaign's Spend of 7 is in no app row"
    );
    let days = campaign_days(&db).await;
    assert_eq!(days.len(), 2);
    assert_eq!(
        (
            days[0].campaign.as_str(),
            days[0].store_id.as_deref(),
            days[0].spend_usd
        ),
        ("camp-1", Some("com.example.puzzle"), dec("105"))
    );
    assert_eq!(days[0].os.as_deref(), Some("android"));
    assert_eq!(days[0].impressions, 3000);
    assert_eq!(days[0].click_through_installs, Some(24));
    assert_eq!(
        (
            days[1].campaign.as_str(),
            days[1].store_id.as_deref(),
            days[1].spend_usd
        ),
        ("camp-unmapped", None, dec("7")),
        "Data Health still sees the unmapped Spend per campaign"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_second_pass_with_nothing_new_writes_nothing() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-1", "2026-12-12", 11, "40"),
    ];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    let stamp = updated_at_of_hour(&db, "2026-12-12", 10).await;
    let clears = cache.calls();

    let again = rollup.refresh_changed().await.unwrap();

    assert_eq!(again.rows_changed(), 0, "{again:?}");
    assert_eq!(updated_at_of_hour(&db, "2026-12-12", 10).await, stamp);
    assert_eq!(cache.calls(), clears, "nothing changed, so no cache was cleared");
    db.drop_database().await;
}

#[tokio::test]
async fn a_changed_hour_is_rewritten_and_the_other_hours_are_left_alone() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let writer = writer_at(&db, NOW);
    let first = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-1", "2026-12-12", 11, "40"),
    ];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", first), None)
        .await
        .unwrap();
    let (rollup, cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    let untouched = updated_at_of_hour(&db, "2026-12-12", 11).await;

    let revised = vec![
        fact("ad-1", "2026-12-12", 10, "70"),
        fact("ad-1", "2026-12-12", 11, "40"),
    ];
    writer
        .write_batch(&batch(&account, "p2", "2026-12-13T09:55:00+07:00", revised), None)
        .await
        .unwrap();
    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!((report.app_hourly.written, report.campaign_daily.written), (1, 1));
    assert_eq!(
        hourly_spend(&db).await,
        vec![
            ("2026-12-12".to_owned(), 10, "com.example.puzzle".to_owned(), dec("70")),
            ("2026-12-12".to_owned(), 11, "com.example.puzzle".to_owned(), dec("40")),
        ]
    );
    assert_eq!(campaign_days(&db).await[0].spend_usd, dec("110"));
    assert_eq!(updated_at_of_hour(&db, "2026-12-12", 11).await, untouched);
    assert_eq!(
        cache.generation("com.example.puzzle"),
        2,
        "one clear per pass that changed the app"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn creative_totals_follow_the_ads_linked_to_the_creative_and_skip_unmapped_ads() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    db.seed_campaign(&account, "camp-unmapped", None).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-2", "2026-12-12", 11, "40"),
        in_campaign(fact("ad-3", "2026-12-12", 10, "7"), "camp-unmapped"),
        fact("ad-4", "2026-12-12", 10, "3"),
    ];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    link_creative(&db, &account, "ad-1", "Hook A").await;
    link_creative(&db, &account, "ad-2", "Hook A").await;
    link_creative(&db, &account, "ad-3", "Hook C").await;
    let (rollup, _cache) = rollup(&db);

    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!(report.creative_daily.written, 1);
    assert_eq!(
        creative_days(&db).await,
        vec![(
            "2026-12-12".to_owned(),
            "Hook A".to_owned(),
            "com.example.puzzle".to_owned(),
            "android".to_owned(),
            dec("100")
        )],
        "ad-1 and ad-2 share a creative; ad-3 has no App and ad-4 no creative"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn the_pass_records_how_far_it_got_and_a_fresh_start_rolls_up_all_stored_days() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let writer = writer_at(&db, NOW);
    seed_history(&writer, &account, "2026-12-01", 5, 9, "10").await;
    let (rollup, _cache) = rollup_with(
        &db,
        RollupConfig {
            chunk_dates: 2,
            ..RollupConfig::default()
        },
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM rollup_watermarks")
            .fetch_one(&db.pool)
            .await
            .unwrap(),
        0
    );

    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!(
        report.app_hourly.written, 5,
        "five days, rolled up two days per transaction"
    );
    let (stored, newest): (chrono::DateTime<chrono::Utc>, chrono::DateTime<chrono::Utc>) = sqlx::query_as(
        "SELECT (SELECT observed_through FROM rollup_watermarks WHERE source_table = 'fact_delivery_hourly'), \
                (SELECT max(observed_at) FROM fact_delivery_hourly)",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(stored, newest);
    db.drop_database().await;
}

#[tokio::test]
async fn rebuilding_dates_repairs_a_rollup_that_drifted_from_the_facts() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-1", "2026-12-13", 10, "20"),
    ];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-14T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    sqlx::query("UPDATE agg_app_hourly_spend SET spend_usd = 999")
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM agg_campaign_daily WHERE reporting_date = '2026-12-13'")
        .execute(&db.pool)
        .await
        .unwrap();

    let report = rollup
        .rebuild_dates(date("2026-12-12"), date("2026-12-13"))
        .await
        .unwrap();

    assert_eq!((report.app_hourly.written, report.campaign_daily.written), (2, 1));
    assert_eq!(
        hourly_spend(&db).await.iter().map(|row| row.3).collect::<Vec<_>>(),
        vec![dec("60"), dec("20")]
    );
    assert_eq!(campaign_days(&db).await.len(), 2);
    db.drop_database().await;
}

// A writer transaction stamps observed_at when it starts, so a row can commit after a pass already moved the
// watermark beyond its stamp. The pass reads back `overlap` before the watermark to still find it.
async fn commit_a_row_stamped_before_the_watermark(db: &TestDb) {
    sqlx::query(
        "UPDATE fact_delivery_hourly SET spend_usd = 80, spend_original = 80, \
         observed_at = (SELECT observed_through FROM rollup_watermarks) - interval '2 minutes' \
         WHERE reporting_hour = 10",
    )
    .execute(&db.pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn a_row_that_commits_after_the_watermark_passed_its_stamp_is_still_picked_up() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let rows = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-1", "2026-12-12", 11, "40"),
    ];
    writer_at(&db, NOW)
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();

    commit_a_row_stamped_before_the_watermark(&db).await;
    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!(report.app_hourly.written, 1);
    assert_eq!(hourly_spend(&db).await[0].3, dec("80"));
    db.drop_database().await;
}

#[tokio::test]
async fn without_an_overlap_that_late_row_would_be_missed() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let rows = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-1", "2026-12-12", 11, "40"),
    ];
    writer_at(&db, NOW)
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup_with(
        &db,
        RollupConfig {
            overlap: chrono::Duration::zero(),
            ..RollupConfig::default()
        },
    );
    rollup.refresh_changed().await.unwrap();

    commit_a_row_stamped_before_the_watermark(&db).await;
    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!(report.rows_changed(), 0, "this is what the overlap exists for");
    assert_eq!(hourly_spend(&db).await[0].3, dec("60"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_stamp_from_the_future_cannot_push_the_watermark_past_the_database_clock() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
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
    sqlx::query("UPDATE fact_delivery_hourly SET observed_at = now() + interval '30 days'")
        .execute(&db.pool)
        .await
        .unwrap();
    let (rollup, _cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();

    sqlx::query("UPDATE fact_delivery_hourly SET spend_usd = 61, spend_original = 61, observed_at = now()")
        .execute(&db.pool)
        .await
        .unwrap();
    let report = rollup.refresh_changed().await.unwrap();

    assert_eq!(
        report.app_hourly.written, 1,
        "a row written now is not hidden behind the bad stamp"
    );
    assert_eq!(hourly_spend(&db).await[0].3, dec("61"));
    db.drop_database().await;
}

async fn mapped_world(db: &TestDb) -> (data_core::ingest::account::AccountContext, sqlx::types::Uuid) {
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    (account, app)
}

#[tokio::test]
async fn a_fact_the_writer_moves_to_another_app_leaves_the_old_apps_hour() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, _puzzle) = mapped_world(&db).await;
    let racer = db.seed_app("com.example.racer", "android").await;
    let rows = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-1", "2026-12-12", 11, "40"),
    ];
    writer_at(&db, NOW)
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();

    // The campaign moves and its mapping.changed is lost; a re-pull of hour 10 lands under the new App.
    sqlx::query("UPDATE campaigns SET app_id = $1 WHERE external_id = 'camp-1'")
        .bind(racer)
        .execute(&db.pool)
        .await
        .unwrap();
    writer_at(&db, NOW)
        .write_batch(
            &batch(
                &account,
                "p2",
                "2026-12-13T10:50:00+07:00",
                vec![fact("ad-1", "2026-12-12", 10, "60")],
            ),
            None,
        )
        .await
        .unwrap();
    rollup.refresh_changed().await.unwrap();

    assert_eq!(
        hourly_spend(&db).await,
        vec![
            ("2026-12-12".to_owned(), 10, "com.example.racer".to_owned(), dec("60")),
            ("2026-12-12".to_owned(), 11, "com.example.puzzle".to_owned(), dec("40")),
        ],
        "hour 10 is counted under the new App only"
    );

    rollup
        .rebuild_dates(date("2026-12-12"), date("2026-12-12"))
        .await
        .unwrap();
    assert_eq!(
        hourly_spend(&db).await,
        vec![
            ("2026-12-12".to_owned(), 10, "com.example.racer".to_owned(), dec("60")),
            ("2026-12-12".to_owned(), 11, "com.example.racer".to_owned(), dec("40")),
        ],
        "the repair moves the rest"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_rollup_row_without_any_fact_left_is_removed_by_a_rebuild() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, puzzle) = mapped_world(&db).await;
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
    let (rollup, _cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    sqlx::query(
        "INSERT INTO agg_app_hourly_spend (reporting_date, reporting_hour, app_id, os, platform_code, spend_usd, \
           spend_original_by_ccy, fx_provisional, impressions, link_clicks) \
         VALUES ('2026-12-12', 5, $1, 'android', 'meta', 9, '{\"USD\": \"9\"}', false, 1, 1)",
    )
    .bind(puzzle)
    .execute(&db.pool)
    .await
    .unwrap();

    rollup
        .rebuild_dates(date("2026-12-12"), date("2026-12-12"))
        .await
        .unwrap();

    assert_eq!(hourly_spend(&db).await.len(), 1);
    db.drop_database().await;
}

#[tokio::test]
async fn a_writer_transaction_longer_than_the_overlap_is_still_picked_up() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, _app) = mapped_world(&db).await;
    let rows = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-1", "2026-12-12", 11, "40"),
    ];
    writer_at(&db, NOW)
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup_with(
        &db,
        RollupConfig {
            overlap: chrono::Duration::zero(),
            ..RollupConfig::default()
        },
    );
    rollup.refresh_changed().await.unwrap();

    // A slow writer: its transaction starts, so its stamp is taken, before the other write and the next pass.
    let mut slow = db.pool.begin().await.unwrap();
    sqlx::query("SELECT 1").execute(&mut *slow).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    sqlx::query(
        "UPDATE fact_delivery_hourly SET spend_usd = 41, spend_original = 41, observed_at = now() \
                 WHERE reporting_hour = 11",
    )
    .execute(&db.pool)
    .await
    .unwrap();
    rollup.refresh_changed().await.unwrap();
    sqlx::query(
        "UPDATE fact_delivery_hourly SET spend_usd = 80, spend_original = 80, observed_at = now() \
                 WHERE reporting_hour = 10",
    )
    .execute(&mut *slow)
    .await
    .unwrap();
    slow.commit().await.unwrap();
    rollup.refresh_changed().await.unwrap();

    assert_eq!(
        hourly_spend(&db).await.iter().map(|row| row.3).collect::<Vec<_>>(),
        vec![dec("80"), dec("41")]
    );
    db.drop_database().await;
}
