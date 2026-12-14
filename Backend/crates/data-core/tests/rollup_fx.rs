// fx.updated against a real Postgres: the facts of the date are priced again with the stored rate and the rollups
// follow (acceptance: after fx.updated the rolled up spend_usd of that day is the new one).

mod rollup_support;
mod writer_support;

use rollup_support::*;
use writer_support::*;

const STORE_ID: &str = "com.example.puzzle";

async fn vnd_account(db: &TestDb) -> (data_core::ingest::account::AccountContext, sqlx::types::Uuid) {
    let account = db.seed_account("meta", "act_vnd", "VND", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app(STORE_ID, "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    (account, app)
}

#[tokio::test]
async fn an_official_rate_reprices_the_day_and_the_rollup_shows_the_new_spend() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, _app) = vnd_account(&db).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![
        provisional(priced("ad-1", "camp-1", "2026-12-12", 10, "VND", "1270000", "25400")),
        provisional(priced("ad-2", "camp-1", "2026-12-12", 10, "VND", "1270000", "25400")),
        provisional(priced("ad-1", "camp-1", "2026-12-12", 11, "VND", "508000", "25400")),
        priced("ad-1", "camp-1", "2026-12-11", 10, "VND", "2540000", "25400"),
    ];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    let before = hourly(&db).await;
    assert_eq!(
        before[1].spend_usd,
        dec("100"),
        "2540000 VND at 25400 on 2026-12-12 hour 10"
    );
    assert!(before[1].provisional);
    seed_fx(&db, "2026-12-12", "VND", "25420", false).await;
    let clears = cache.generation(STORE_ID);

    let report = rollup
        .handle_event(&fx_updated("2026-12-12", "VND", "25420", "vietcombank"))
        .await
        .unwrap();

    assert_eq!(report.facts_updated, 3);
    let (spend, rate, still_provisional, _) = fact_row(&db, "2026-12-12", 10, "ad-1").await;
    assert_eq!((spend, rate, still_provisional), (dec("49.9607"), dec("25420"), false));
    let rolled = hourly(&db).await;
    assert_eq!(
        rolled
            .iter()
            .map(|row| (row.day.as_str(), row.hour, row.spend_usd, row.provisional))
            .collect::<Vec<_>>(),
        vec![
            ("2026-12-11", 10, dec("100"), false),
            ("2026-12-12", 10, dec("99.9214"), false),
            ("2026-12-12", 11, dec("19.9843"), false),
        ],
        "hour 10 is 2 ads of 1270000 VND at the official rate 25420; the other day keeps its own rate"
    );
    assert_eq!(
        rolled[1].by_currency,
        serde_json::json!({"VND": "2540000"}),
        "Original Currency is unchanged"
    );
    let days = campaign_days(&db).await;
    assert_eq!(
        days.iter()
            .map(|row| (row.day.as_str(), row.spend_usd, row.provisional))
            .collect::<Vec<_>>(),
        vec![
            ("2026-12-11", dec("100"), false),
            ("2026-12-12", dec("119.9057"), false)
        ]
    );
    assert_eq!(
        cache.generation(STORE_ID),
        clears + 1,
        "the Cost Export cache of the app was cleared"
    );
    assert!(report.invalidated_store_ids.contains(STORE_ID));
    db.drop_database().await;
}

#[tokio::test]
async fn handling_the_same_event_again_changes_no_row_but_clears_the_cache_again() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, _app) = vnd_account(&db).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![provisional(priced(
        "ad-1",
        "camp-1",
        "2026-12-12",
        10,
        "VND",
        "1270000",
        "25400",
    ))];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    seed_fx(&db, "2026-12-12", "VND", "25420", false).await;
    let event = fx_updated("2026-12-12", "VND", "25420", "vietcombank");
    rollup.handle_event(&event).await.unwrap();
    let stamp = updated_at_of_hour(&db, "2026-12-12", 10).await;
    let clears = cache.generation(STORE_ID);

    let again = rollup.handle_event(&event).await.unwrap();

    assert_eq!((again.facts_updated, again.rows_changed()), (0, 0));
    assert_eq!(updated_at_of_hour(&db, "2026-12-12", 10).await, stamp);
    assert_eq!(
        cache.generation(STORE_ID),
        clears + 1,
        "a retry of a failed clear must still clear"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn a_late_rate_also_moves_the_stand_in_of_later_days_that_are_still_provisional() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, _app) = vnd_account(&db).await;
    seed_fx(&db, "2026-12-10", "VND", "25300", false).await;
    seed_fx(&db, "2026-12-14", "VND", "25500", false).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![
        provisional(priced("ad-1", "camp-1", "2026-12-12", 10, "VND", "1265000", "25300")),
        provisional(priced("ad-1", "camp-1", "2026-12-13", 10, "VND", "1265000", "25300")),
        priced("ad-1", "camp-1", "2026-12-14", 10, "VND", "1275000", "25500"),
    ];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-14T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    seed_fx(&db, "2026-12-12", "VND", "25400", false).await;

    let report = rollup
        .handle_event(&fx_updated("2026-12-12", "VND", "25400", "vietcombank"))
        .await
        .unwrap();

    assert_eq!(report.facts_updated, 2);
    let dec_12 = fact_row(&db, "2026-12-12", 10, "ad-1").await;
    assert_eq!((dec_12.0, dec_12.1, dec_12.2), (dec("49.8031"), dec("25400"), false));
    let dec_13 = fact_row(&db, "2026-12-13", 10, "ad-1").await;
    assert_eq!(
        (dec_13.0, dec_13.1, dec_13.2),
        (dec("49.8031"), dec("25400"), true),
        "no rate of its own: the new 25400 stands in, so it stays provisional"
    );
    let dec_14 = fact_row(&db, "2026-12-14", 10, "ad-1").await;
    assert_eq!(
        (dec_14.1, dec_14.2),
        (dec("25500"), false),
        "a day with its own rate is never touched"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn an_admin_override_beats_the_provider_rate_of_the_same_day() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, _app) = vnd_account(&db).await;
    seed_fx(&db, "2026-12-12", "VND", "25420", false).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![priced("ad-1", "camp-1", "2026-12-12", 10, "VND", "2542000", "25420")];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();
    assert_eq!(hourly(&db).await[0].spend_usd, dec("100"));
    seed_fx(&db, "2026-12-12", "VND", "25000", true).await;

    rollup
        .handle_event(&fx_updated("2026-12-12", "VND", "25000", "override"))
        .await
        .unwrap();

    assert_eq!(hourly(&db).await[0].spend_usd, dec("101.68"));
    assert_eq!(fact_row(&db, "2026-12-12", 10, "ad-1").await.1, dec("25000"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_currency_without_any_stored_rate_is_left_as_it_is() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, _app) = vnd_account(&db).await;
    let writer = writer_at(&db, NOW);
    let rows = vec![provisional(priced(
        "ad-1",
        "camp-1",
        "2026-12-12",
        10,
        "THB",
        "3500",
        "35",
    ))];
    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();
    let (rollup, _cache) = rollup(&db);
    rollup.refresh_changed().await.unwrap();

    let report = rollup
        .handle_event(&fx_updated("2026-12-12", "THB", "35", "vietcombank"))
        .await
        .unwrap();

    assert_eq!((report.facts_updated, report.rows_changed()), (0, 0));
    assert_eq!(fact_row(&db, "2026-12-12", 10, "ad-1").await.0, dec("100"));
    db.drop_database().await;
}

#[tokio::test]
async fn a_batch_priced_before_the_rate_arrived_and_committed_after_its_event_is_repriced_by_the_next_pass() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let (account, _app) = vnd_account(&db).await;
    seed_fx(&db, "2026-12-10", "VND", "25300", false).await;
    let (rollup, cache) = rollup(&db);
    // The official rate of 12-12 and the stand-in 12-11 land, and their events are handled, while the batch is in
    // flight with rows priced on the older stand-in.
    seed_fx(&db, "2026-12-11", "VND", "25350", false).await;
    rollup
        .handle_event(&fx_updated("2026-12-11", "VND", "25350", "vietcombank"))
        .await
        .unwrap();
    seed_fx(&db, "2026-12-12", "VND", "25400", false).await;
    rollup
        .handle_event(&fx_updated("2026-12-12", "VND", "25400", "vietcombank"))
        .await
        .unwrap();
    let rows = vec![
        provisional(priced("ad-1", "camp-1", "2026-12-12", 10, "VND", "1270000", "25300")),
        provisional(priced("ad-1", "camp-1", "2026-12-13", 10, "VND", "1265000", "25300")),
    ];
    writer_at(&db, NOW)
        .write_batch(&batch(&account, "p1", "2026-12-14T09:50:00+07:00", rows), None)
        .await
        .unwrap();

    rollup.refresh_changed().await.unwrap();

    let official = fact_row(&db, "2026-12-12", 10, "ad-1").await;
    assert_eq!((official.0, official.1, official.2), (dec("50"), dec("25400"), false));
    let stand_in = fact_row(&db, "2026-12-13", 10, "ad-1").await;
    assert_eq!(
        (stand_in.0, stand_in.1, stand_in.2),
        (dec("49.8031"), dec("25400"), true),
        "the stand-in is now the 12-12 rate"
    );
    assert_eq!(
        hourly(&db).await.iter().map(|row| row.spend_usd).collect::<Vec<_>>(),
        vec![dec("50"), dec("49.8031")]
    );
    let clears = cache.generation(STORE_ID);
    rollup.refresh_changed().await.unwrap();
    assert_eq!(
        cache.generation(STORE_ID),
        clears,
        "a pass with nothing to reprice clears nothing"
    );
    db.drop_database().await;
}
