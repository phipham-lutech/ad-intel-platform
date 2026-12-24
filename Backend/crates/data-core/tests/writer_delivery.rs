// The writer against a real Postgres: COPY into staging, the conditional upsert, watermarks, stale batches and the
// structure rows a delivery row needs. Anomaly Hold and Spend revisions have their own files.

mod writer_support;

use data_core::ingest::rows::{DeliveryFact, Os};
use data_core::ingest::sink::{BatchSink, SinkError};
use writer_support::*;

const NOW: &str = "2026-12-14T10:00:00+07:00";

#[tokio::test]
async fn a_batch_lands_in_the_fact_table_and_marks_its_hours_ok() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let app = db.seed_app("com.example.puzzle", "android").await;
    db.seed_campaign(&account, "camp-1", Some(app)).await;
    let writer = writer_at(&db, NOW);

    let first = batch(
        &account,
        "payload-1",
        "2026-12-13T09:50:00+07:00",
        vec![
            fact("ad-1", "2026-12-12", 10, "60"),
            fact("ad-1", "2026-12-12", 11, "40"),
        ],
    );
    let report = writer.write_batch(&first, None).await.unwrap();

    assert_eq!((report.staged, report.inserted, report.updated), (2, 2, 0));
    assert_eq!(db.spend_of("2026-12-12", 10, "ad-1").await, Some(dec("60")));
    assert_eq!(db.spend_of("2026-12-12", 11, "ad-1").await, Some(dec("40")));
    assert_eq!(
        db.watermark_status(&account, "2026-12-12", 10).await.as_deref(),
        Some("ok")
    );
    assert_eq!(
        db.watermark_status(&account, "2026-12-12", 11).await.as_deref(),
        Some("ok")
    );
    let (sha, r2_key): (Option<String>, Option<String>) = sqlx::query_as(
        "SELECT payload_sha256, r2_key FROM ingestion_watermarks WHERE reporting_hour = 10 AND kind = 'delivery'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(sha.as_deref(), Some(first.message.sha256.as_str()));
    assert_eq!(r2_key.as_deref(), Some(first.message.r2_key.as_str()));
    let (app_id, os, campaign): (Option<sqlx::types::Uuid>, Option<String>, sqlx::types::Uuid) =
        sqlx::query_as("SELECT app_id, os, campaign_id FROM fact_delivery_hourly WHERE reporting_hour = 10")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(
        (app_id, os.as_deref()),
        (Some(app), Some("android")),
        "the app comes from the campaign"
    );
    let known: sqlx::types::Uuid = sqlx::query_scalar("SELECT id FROM campaigns WHERE external_id = 'camp-1'")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(campaign, known);
    assert_eq!(
        db.count("stg_fact_delivery_hourly").await,
        0,
        "staging is empty once the batch is committed"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn writing_the_same_rows_again_updates_no_row() {
    let Some(url) = database_url() else { return };
    // One connection: the writer and the counters below share a backend, so the pg_stat numbers are exact.
    let db = TestDb::create(&url, 1).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    let rows = || {
        vec![
            fact("ad-1", "2026-12-12", 10, "60"),
            fact("ad-1", "2026-12-12", 11, "40"),
        ]
    };

    writer
        .write_batch(&batch(&account, "payload-1", "2026-12-13T09:50:00+07:00", rows()), None)
        .await
        .unwrap();
    let (inserted_before, updated_before) = db.fact_tuple_counters().await;
    assert_eq!((inserted_before, updated_before), (2, 0));

    // Another payload (another digest and fetch time) that normalizes to the very same rows.
    let report = writer
        .write_batch(&batch(&account, "payload-2", "2026-12-13T09:55:00+07:00", rows()), None)
        .await
        .unwrap();
    assert_eq!(
        (report.staged, report.inserted, report.updated, report.unchanged),
        (2, 0, 0, 2)
    );
    let (inserted_after, updated_after) = db.fact_tuple_counters().await;
    assert_eq!(
        updated_after, updated_before,
        "pg_stat n_tup_upd did not move: no row was updated"
    );
    assert_eq!(inserted_after, inserted_before);

    // The control: the counter does move when a value really changes, so the check above can fail.
    let changed = vec![
        fact("ad-1", "2026-12-12", 10, "60"),
        fact("ad-1", "2026-12-12", 11, "41"),
    ];
    let report = writer
        .write_batch(
            &batch(&account, "payload-3", "2026-12-13T10:00:00+07:00", changed),
            None,
        )
        .await
        .unwrap();
    assert_eq!((report.inserted, report.updated, report.unchanged), (0, 1, 1));
    let (_, updated_changed) = db.fact_tuple_counters().await;
    assert_eq!(updated_changed, updated_before + 1, "only the changed row was updated");
    assert_eq!(db.spend_of("2026-12-12", 11, "ad-1").await, Some(dec("41")));
    db.drop_database().await;
}

#[tokio::test]
async fn every_value_column_is_compared_not_only_spend() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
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

    let mut moved = fact("ad-1", "2026-12-12", 10, "60");
    moved.video_plays = Some(901);
    moved.click_through_installs = None;
    let report = writer
        .write_batch(&batch(&account, "p2", "2026-12-13T09:55:00+07:00", vec![moved]), None)
        .await
        .unwrap();
    assert_eq!(report.updated, 1);
    let (plays, installs): (Option<i64>, Option<i64>) =
        sqlx::query_as("SELECT video_plays, click_through_installs FROM fact_delivery_hourly")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(
        (plays, installs),
        (Some(901), None),
        "a count that became NULL is written as NULL, not skipped"
    );

    let edits: [fn(&mut DeliveryFact); 9] = [
        |f| f.impressions += 1,
        |f| f.link_clicks += 1,
        |f| f.all_clicks += 1,
        |f| f.view_through_installs = Some(3),
        |f| f.hook_views = Some(301),
        |f| f.os = Some(Os::Ios),
        |f| f.fx_provisional = true,
        |f| f.fx_rate_applied = dec("1.1"),
        |f| f.spend_usd = dec("66"),
    ];
    let mut current = fact("ad-1", "2026-12-12", 10, "60");
    current.video_plays = Some(901);
    current.click_through_installs = None;
    for (index, edit) in edits.iter().enumerate() {
        edit(&mut current);
        let fetched_at = format!("2026-12-13T09:56:{index:02}+07:00");
        let next = batch(&account, &format!("edit-{index}"), &fetched_at, vec![current.clone()]);
        let report = writer.write_batch(&next, None).await.unwrap();
        assert_eq!(report.updated, 1, "edit {index} was not written");
    }
    db.drop_database().await;
}

#[tokio::test]
async fn a_batch_older_than_what_is_stored_does_not_overwrite_it() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    writer
        .write_batch(
            &batch(
                &account,
                "new",
                "2026-12-13T12:00:00+07:00",
                vec![fact("ad-1", "2026-12-12", 10, "80")],
            ),
            None,
        )
        .await
        .unwrap();

    let stale = batch(
        &account,
        "old",
        "2026-12-13T09:00:00+07:00",
        vec![
            fact("ad-1", "2026-12-12", 10, "60"),
            fact("ad-1", "2026-12-12", 11, "5"),
        ],
    );
    let report = writer.write_batch(&stale, None).await.unwrap();

    assert_eq!(report.skipped_slots, 1);
    assert_eq!(
        db.spend_of("2026-12-12", 10, "ad-1").await,
        Some(dec("80")),
        "the newer reading stays"
    );
    assert_eq!(
        db.spend_of("2026-12-12", 11, "ad-1").await,
        Some(dec("5")),
        "an hour the newer batch lacks is written"
    );
    db.drop_database().await;
}

#[tokio::test]
async fn an_hour_the_payload_covers_without_rows_still_gets_an_ok_watermark() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    let covered = with_hours(
        batch(
            &account,
            "p1",
            "2026-12-13T09:50:00+07:00",
            vec![fact("ad-1", "2026-12-12", 10, "60")],
        ),
        "2026-12-12",
        &[10, 11, 12],
    );

    writer.write_batch(&covered, None).await.unwrap();

    for hour in [10, 11, 12] {
        assert_eq!(
            db.watermark_status(&account, "2026-12-12", hour).await.as_deref(),
            Some("ok"),
            "hour {hour}"
        );
    }
    assert_eq!(db.count("fact_delivery_hourly").await, 1);
    db.drop_database().await;
}

#[tokio::test]
async fn a_day_level_backfill_never_replaces_hours_that_were_synced_hourly() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    writer
        .write_batch(
            &batch(
                &account,
                "hourly",
                "2026-12-13T09:50:00+07:00",
                vec![fact("ad-1", "2026-12-05", 0, "10")],
            ),
            None,
        )
        .await
        .unwrap();

    let mut day_row = fact("ad-1", "2026-12-05", 0, "300");
    day_row.hourly_unavailable = true;
    let mut daily = batch(&account, "daily", "2026-12-13T10:00:00+07:00", vec![day_row]);
    let mut value = serde_json::to_value(&daily.message).unwrap();
    value["hourly_unavailable"] = serde_json::json!(true);
    daily.message = serde_json::from_value(value).unwrap();
    let report = writer.write_batch(&daily, None).await.unwrap();

    assert_eq!(report.skipped_slots, 1);
    assert_eq!(db.spend_of("2026-12-05", 0, "ad-1").await, Some(dec("10")));
    db.drop_database().await;
}

#[tokio::test]
async fn unknown_campaigns_and_ads_are_created_and_the_campaign_is_flagged_unmapped() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    let mut other = FactSpec::new("ad-2", "2026-12-12", 10, "7");
    other.campaign = "camp-2";
    let rows = vec![fact("ad-1", "2026-12-12", 10, "60"), other.build()];

    writer
        .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();

    assert_eq!(db.count("campaigns").await, 2);
    assert_eq!(db.count("ads").await, 2);
    let unmapped: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM data_health_alerts WHERE kind = 'unmapped_campaign' AND status = 'open'",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(unmapped, 2);
    let app_ids: i64 = sqlx::query_scalar("SELECT count(*) FROM fact_delivery_hourly WHERE app_id IS NULL")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(app_ids, 2, "Spend is kept with a NULL app");

    writer
        .write_batch(
            &batch(
                &account,
                "p2",
                "2026-12-13T09:55:00+07:00",
                vec![fact("ad-1", "2026-12-12", 11, "1")],
            ),
            None,
        )
        .await
        .unwrap();
    assert_eq!(db.count("campaigns").await, 2, "a known campaign is reused");
    assert_eq!(db.count("ads").await, 2);
    let alerts = db.count("data_health_alerts").await;
    assert_eq!(alerts, 2, "no second alert for the same campaign");
    db.drop_database().await;
}

#[tokio::test]
async fn a_date_without_a_partition_gets_one_before_the_copy() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);

    writer
        .write_batch(
            &batch(
                &account,
                "far",
                "2030-03-02T09:50:00+07:00",
                vec![fact("ad-1", "2030-03-01", 4, "9")],
            ),
            None,
        )
        .await
        .unwrap();

    assert_eq!(db.spend_of("2030-03-01", 4, "ad-1").await, Some(dec("9")));
    db.drop_database().await;
}

#[tokio::test]
async fn a_failed_batch_leaves_nothing_behind() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);
    // The check constraint on spend_original rejects the second row after the first one was staged and upserted.
    let mut broken = fact("ad-2", "2026-12-12", 10, "5");
    broken.spend_original = dec("-1");
    let rows = vec![fact("ad-1", "2026-12-12", 10, "60"), broken];

    let err = writer
        .write(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows))
        .await
        .unwrap_err();

    assert!(matches!(err, SinkError::Rejected(_)), "{err:?}");
    assert_eq!(db.count("fact_delivery_hourly").await, 0);
    assert_eq!(db.count("stg_fact_delivery_hourly").await, 0);
    assert_eq!(db.count("ingestion_watermarks").await, 0);
    db.drop_database().await;
}

#[tokio::test]
async fn only_delivery_batches_with_an_ad_account_are_accepted() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = writer_at(&db, NOW);

    let mut structure = batch(&account, "p1", "2026-12-13T09:50:00+07:00", Vec::new());
    let mut value = serde_json::to_value(&structure.message).unwrap();
    value["kind"] = serde_json::json!("structure");
    structure.message = serde_json::from_value(value).unwrap();
    assert!(matches!(writer.write(&structure).await, Err(SinkError::Rejected(_))));

    let mut no_account = batch(
        &account,
        "p2",
        "2026-12-13T09:50:00+07:00",
        vec![fact("ad-1", "2026-12-12", 1, "1")],
    );
    no_account.account.ad_account_id = None;
    assert!(matches!(writer.write(&no_account).await, Err(SinkError::Rejected(_))));

    let empty = batch(&account, "p3", "2026-12-13T09:50:00+07:00", Vec::new());
    assert!(writer.write(&empty).await.is_ok(), "nothing to write is not an error");
    db.drop_database().await;
}

#[tokio::test]
async fn writers_racing_for_the_same_hour_end_with_the_newest_fetch_whatever_the_order() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let writer = std::sync::Arc::new(writer_at(&db, NOW));

    for hour in 0..8u8 {
        let older = batch(
            &account,
            &format!("old-{hour}"),
            "2026-12-13T09:00:00+07:00",
            vec![fact("ad-1", "2026-12-12", hour, "60")],
        );
        let newer = batch(
            &account,
            &format!("new-{hour}"),
            "2026-12-13T12:00:00+07:00",
            vec![fact("ad-1", "2026-12-12", hour, "80")],
        );
        let (first, second) = tokio::join!(writer.write_batch(&older, None), writer.write_batch(&newer, None));
        first.unwrap();
        second.unwrap();
        assert_eq!(
            db.spend_of("2026-12-12", i16::from(hour), "ad-1").await,
            Some(dec("80")),
            "hour {hour}"
        );
    }
    assert_eq!(db.count("stg_fact_delivery_hourly").await, 0);
    db.drop_database().await;
}

#[tokio::test]
async fn a_batch_bigger_than_one_copy_chunk_is_staged_in_pieces() {
    let Some(url) = database_url() else { return };
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let config = data_core::writer::WriterConfig {
        copy_chunk_bytes: 300,
        ..Default::default()
    };
    let writer = writer_at(&db, NOW).with_config(config);
    let rows: Vec<_> = (0..60)
        .map(|index| fact(&format!("ad-{index}"), "2026-12-12", 7, "1.5"))
        .collect();

    let report = writer
        .write_batch(&batch(&account, "big", "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap();

    assert_eq!((report.staged, report.inserted), (60, 60));
    assert_eq!(db.count("fact_delivery_hourly").await, 60);
    assert_eq!(db.count("ads").await, 60);
    db.drop_database().await;
}
