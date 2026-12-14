// mapping.changed against a real Postgres: assigning an App to an unmapped campaign puts its Spend into the rollup of
// that App, moving it takes the Spend out of the old App, and both Cost Export caches are cleared.

mod rollup_support;
mod writer_support;

use sqlx::types::Uuid;
use writer_support::*;

use rollup_support::*;

const PUZZLE: &str = "com.example.puzzle";
const RACER: &str = "com.example.racer";

struct World {
    db: TestDb,
    puzzle: Uuid,
    racer: Uuid,
}

async fn world(url: &str) -> (World, data_core::ingest::account::AccountContext) {
    let db = TestDb::create(url, 4).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    let puzzle = db.seed_app(PUZZLE, "android").await;
    let racer = db.seed_app(RACER, "android").await;
    (World { db, puzzle, racer }, account)
}

// No delivery source reports an OS, so the rows go in with none, as the normalizers produce them.
async fn write_report(
    db: &TestDb,
    account: &data_core::ingest::account::AccountContext,
    tag: &str,
    rows: Vec<data_core::ingest::rows::DeliveryFact>,
) -> data_core::writer::WriteReport {
    let rows = rows
        .into_iter()
        .map(|mut row| {
            row.os = None;
            row
        })
        .collect();
    writer_at(db, NOW)
        .write_batch(&batch(account, tag, "2026-12-13T09:50:00+07:00", rows), None)
        .await
        .unwrap()
}

async fn write(
    db: &TestDb,
    account: &data_core::ingest::account::AccountContext,
    tag: &str,
    rows: Vec<data_core::ingest::rows::DeliveryFact>,
) {
    write_report(db, account, tag, rows).await;
}

#[tokio::test]
async fn assigning_an_app_to_an_unmapped_campaign_puts_its_spend_into_that_apps_rollup() {
    let Some(url) = database_url() else { return };
    let (world, account) = world(&url).await;
    let db = &world.db;
    db.seed_campaign(&account, "camp-1", Some(world.puzzle)).await;
    db.seed_campaign(&account, "camp-unmapped", None).await;
    write(
        db,
        &account,
        "p1",
        vec![
            fact("ad-1", "2026-12-12", 10, "60"),
            in_campaign(fact("ad-2", "2026-12-12", 10, "7"), "camp-unmapped"),
            in_campaign(fact("ad-2", "2026-12-12", 11, "9"), "camp-unmapped"),
            in_campaign(fact("ad-2", "2026-12-11", 3, "4"), "camp-unmapped"),
        ],
    )
    .await;
    link_creative(db, &account, "ad-2", "Hook B").await;
    let (rollup, cache) = rollup(db);
    rollup.refresh_changed().await.unwrap();
    assert_eq!(
        hourly_spend(db).await.len(),
        1,
        "before: only the mapped campaign is in an App rollup"
    );
    assert!(
        creative_days(db).await.is_empty(),
        "an ad of an unmapped campaign has no App to roll up under"
    );

    assign_app(db, "camp-unmapped", Some(world.racer)).await;
    let campaign = campaign_id(db, "camp-unmapped").await;
    let report = rollup
        .handle_event(&mapping_changed(campaign, None, Some(world.racer)))
        .await
        .unwrap();

    assert_eq!(report.facts_updated, 3);
    assert_eq!(
        hourly_spend(db).await,
        vec![
            ("2026-12-11".to_owned(), 3, RACER.to_owned(), dec("4")),
            ("2026-12-12".to_owned(), 10, PUZZLE.to_owned(), dec("60")),
            ("2026-12-12".to_owned(), 10, RACER.to_owned(), dec("7")),
            ("2026-12-12".to_owned(), 11, RACER.to_owned(), dec("9")),
        ],
        "the unmapped Spend of every stored day shows under the new App; the other App is unchanged"
    );
    let days = campaign_days(db).await;
    let unmapped = days
        .iter()
        .find(|row| row.campaign == "camp-unmapped" && row.day == "2026-12-12")
        .unwrap();
    assert_eq!(
        (unmapped.store_id.as_deref(), unmapped.spend_usd),
        (Some(RACER), dec("16"))
    );
    assert_eq!(
        creative_days(db)
            .await
            .iter()
            .map(|row| (row.2.as_str(), row.4))
            .collect::<Vec<_>>(),
        vec![(RACER, dec("4")), (RACER, dec("16"))]
    );
    let (_, _, _, app) = fact_row(db, "2026-12-12", 10, "ad-2").await;
    assert_eq!(
        app,
        Some(world.racer),
        "the fact rows carry the App of their campaign again"
    );
    assert_eq!(cache.generation(RACER), 1, "cleared by the mapping event");
    assert_eq!(
        cache.generation(PUZZLE),
        1,
        "the other App was cleared by the first refresh only"
    );
    world.db.drop_database().await;
}

#[tokio::test]
async fn moving_a_campaign_takes_its_spend_out_of_the_old_app() {
    let Some(url) = database_url() else { return };
    let (world, account) = world(&url).await;
    let db = &world.db;
    db.seed_campaign(&account, "camp-1", Some(world.puzzle)).await;
    db.seed_campaign(&account, "camp-2", Some(world.puzzle)).await;
    write(
        db,
        &account,
        "p1",
        vec![
            fact("ad-1", "2026-12-12", 10, "60"),
            in_campaign(fact("ad-2", "2026-12-12", 10, "25"), "camp-2"),
        ],
    )
    .await;
    let (rollup, cache) = rollup(db);
    rollup.refresh_changed().await.unwrap();
    let puzzle_before = cache.generation(PUZZLE);

    assign_app(db, "camp-2", Some(world.racer)).await;
    let campaign = campaign_id(db, "camp-2").await;
    rollup
        .handle_event(&mapping_changed(campaign, Some(world.puzzle), Some(world.racer)))
        .await
        .unwrap();

    assert_eq!(
        hourly_spend(db).await,
        vec![
            ("2026-12-12".to_owned(), 10, PUZZLE.to_owned(), dec("60")),
            ("2026-12-12".to_owned(), 10, RACER.to_owned(), dec("25")),
        ]
    );
    assert_eq!(cache.generation(PUZZLE), puzzle_before + 1);
    assert_eq!(cache.generation(RACER), 1);
    world.db.drop_database().await;
}

#[tokio::test]
async fn a_row_a_writer_already_moved_still_leaves_the_old_app_when_the_event_arrives() {
    let Some(url) = database_url() else { return };
    let (world, account) = world(&url).await;
    let db = &world.db;
    db.seed_campaign(&account, "camp-1", Some(world.puzzle)).await;
    write(
        db,
        &account,
        "p1",
        vec![
            fact("ad-1", "2026-12-12", 10, "60"),
            fact("ad-1", "2026-12-12", 11, "40"),
        ],
    )
    .await;
    let (rollup, _cache) = rollup(db);
    rollup.refresh_changed().await.unwrap();

    // The campaign moves, and a new pull of hour 10 lands before the event is handled: the writer stores that hour
    // under the new App by itself.
    assign_app(db, "camp-1", Some(world.racer)).await;
    write(db, &account, "p2", vec![fact("ad-1", "2026-12-12", 10, "65")]).await;
    rollup.refresh_changed().await.unwrap();
    let campaign = campaign_id(db, "camp-1").await;
    rollup
        .handle_event(&mapping_changed(campaign, Some(world.puzzle), Some(world.racer)))
        .await
        .unwrap();

    assert_eq!(
        hourly_spend(db).await,
        vec![
            ("2026-12-12".to_owned(), 10, RACER.to_owned(), dec("65")),
            ("2026-12-12".to_owned(), 11, RACER.to_owned(), dec("40")),
        ],
        "hour 10 must not stay behind under the old App"
    );
    world.db.drop_database().await;
}

#[tokio::test]
async fn removing_the_app_keeps_the_spend_visible_per_campaign_but_out_of_every_app() {
    let Some(url) = database_url() else { return };
    let (world, account) = world(&url).await;
    let db = &world.db;
    db.seed_campaign(&account, "camp-1", Some(world.puzzle)).await;
    write(db, &account, "p1", vec![fact("ad-1", "2026-12-12", 10, "60")]).await;
    let (rollup, cache) = rollup(db);
    rollup.refresh_changed().await.unwrap();

    assign_app(db, "camp-1", None).await;
    let campaign = campaign_id(db, "camp-1").await;
    rollup
        .handle_event(&mapping_changed(campaign, Some(world.puzzle), None))
        .await
        .unwrap();

    assert!(hourly_spend(db).await.is_empty());
    let days = campaign_days(db).await;
    assert_eq!((days[0].store_id.clone(), days[0].spend_usd), (None, dec("60")));
    assert_eq!(cache.generation(PUZZLE), 2);
    world.db.drop_database().await;
}

#[tokio::test]
async fn an_event_for_a_campaign_that_does_not_exist_changes_nothing() {
    let Some(url) = database_url() else { return };
    let (world, _account) = world(&url).await;
    let db = &world.db;
    let (rollup, _cache) = rollup(db);

    let report = rollup
        .handle_event(&mapping_changed(Uuid::from_u128(99), None, Some(world.racer)))
        .await
        .unwrap();

    assert_eq!((report.facts_updated, report.rows_changed()), (0, 0));
    world.db.drop_database().await;
}

// The structure store publishes mapping.changed inside the transaction that changes the campaign and commits after.
// The event can therefore be handled while the campaign row still holds the old App.
async fn handle_while_the_mapping_is_uncommitted(
    db: &TestDb,
    rollup: std::sync::Arc<data_core::rollup::Rollup>,
    campaign: &str,
    previous: Option<Uuid>,
    app: Option<Uuid>,
) -> data_core::rollup::RollupReport {
    let campaign_id = campaign_id(db, campaign).await;
    let mut pending = db.pool.begin().await.unwrap();
    sqlx::query("UPDATE campaigns SET app_id = $2, app_mapping_source = 'manual' WHERE id = $1")
        .bind(campaign_id)
        .bind(app)
        .execute(&mut *pending)
        .await
        .unwrap();
    let event = mapping_changed(campaign_id, previous, app);
    let handled = tokio::spawn(async move { rollup.handle_event(&event).await });
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    pending.commit().await.unwrap();
    handled.await.unwrap().unwrap()
}

async fn fact_apps(db: &TestDb, ad: &str) -> Vec<(Option<Uuid>, Option<String>)> {
    sqlx::query_as(
        "SELECT f.app_id, f.os FROM fact_delivery_hourly f JOIN ads a ON a.id = f.ad_id WHERE a.external_id = $1 \
         ORDER BY f.reporting_date, f.reporting_hour",
    )
    .bind(ad)
    .fetch_all(&db.pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn an_assignment_announced_before_its_commit_still_moves_every_fact_into_the_app() {
    let Some(url) = database_url() else { return };
    let (world, account) = world(&url).await;
    let db = &world.db;
    db.seed_campaign(&account, "camp-unmapped", None).await;
    let unmapped = in_campaign(fact("ad-2", "2026-12-12", 10, "7"), "camp-unmapped");
    let older = in_campaign(fact("ad-2", "2026-12-01", 3, "4"), "camp-unmapped");
    write(db, &account, "p1", vec![unmapped, older]).await;
    let (rollup, cache) = rollup(db);
    rollup.refresh_changed().await.unwrap();
    let rollup = std::sync::Arc::new(rollup);

    let report =
        handle_while_the_mapping_is_uncommitted(db, rollup.clone(), "camp-unmapped", None, Some(world.racer)).await;

    assert_eq!(report.facts_updated, 2, "the event waits for the mapping to commit");
    assert_eq!(
        fact_apps(db, "ad-2").await,
        vec![(Some(world.racer), None); 2],
        "the fact rows take the App and keep the OS the writer stored (none)"
    );
    assert_eq!(
        hourly_spend(db).await,
        vec![
            ("2026-12-01".to_owned(), 3, RACER.to_owned(), dec("4")),
            ("2026-12-12".to_owned(), 10, RACER.to_owned(), dec("7")),
        ]
    );
    assert_eq!(cache.generation(RACER), 1);
    world.db.drop_database().await;
}

#[tokio::test]
async fn pulling_an_identical_payload_after_the_move_changes_no_fact_row() {
    let Some(url) = database_url() else { return };
    let (world, account) = world(&url).await;
    let db = &world.db;
    db.seed_campaign(&account, "camp-unmapped", None).await;
    db.seed_campaign(&account, "camp-1", Some(world.puzzle)).await;
    let rows = || {
        vec![
            in_campaign(fact("ad-2", "2026-12-12", 10, "7"), "camp-unmapped"),
            in_campaign(fact("ad-2", "2026-12-12", 11, "9"), "camp-unmapped"),
            fact("ad-1", "2026-12-12", 10, "60"),
        ]
    };
    write(db, &account, "p1", rows()).await;
    let (rollup, _cache) = rollup(db);
    rollup.refresh_changed().await.unwrap();

    assign_app(db, "camp-unmapped", Some(world.racer)).await;
    let unmapped = campaign_id(db, "camp-unmapped").await;
    rollup
        .handle_event(&mapping_changed(unmapped, None, Some(world.racer)))
        .await
        .unwrap();
    assign_app(db, "camp-1", Some(world.racer)).await;
    let moved = campaign_id(db, "camp-1").await;
    rollup
        .handle_event(&mapping_changed(moved, Some(world.puzzle), Some(world.racer)))
        .await
        .unwrap();
    let before = hourly_spend(db).await;

    let report = write_report(db, &account, "p2", rows()).await;

    assert_eq!(
        (report.inserted, report.updated, report.unchanged),
        (0, 0, 3),
        "the rollup leaves the fact rows as the writer stores them, so the same payload is a no-op (spec 9.3)"
    );
    rollup.refresh_changed().await.unwrap();
    assert_eq!(hourly_spend(db).await, before);
    world.db.drop_database().await;
}

#[tokio::test]
async fn a_move_announced_before_its_commit_leaves_no_spend_in_the_old_app() {
    let Some(url) = database_url() else { return };
    let (world, account) = world(&url).await;
    let db = &world.db;
    db.seed_campaign(&account, "camp-1", Some(world.puzzle)).await;
    write(
        db,
        &account,
        "p1",
        vec![
            fact("ad-1", "2026-12-01", 10, "60"),
            fact("ad-1", "2026-12-12", 11, "40"),
        ],
    )
    .await;
    let (rollup, cache) = rollup(db);
    rollup.refresh_changed().await.unwrap();
    let puzzle_before = cache.generation(PUZZLE);
    let rollup = std::sync::Arc::new(rollup);

    handle_while_the_mapping_is_uncommitted(db, rollup.clone(), "camp-1", Some(world.puzzle), Some(world.racer)).await;
    // The next pull of a recent hour lands under the new App; the incremental pass must not count it twice.
    write(db, &account, "p2", vec![fact("ad-1", "2026-12-12", 11, "45")]).await;
    rollup.refresh_changed().await.unwrap();

    assert_eq!(
        hourly_spend(db).await,
        vec![
            ("2026-12-01".to_owned(), 10, RACER.to_owned(), dec("60")),
            ("2026-12-12".to_owned(), 11, RACER.to_owned(), dec("45")),
        ]
    );
    assert!(cache.generation(PUZZLE) > puzzle_before);
    world.db.drop_database().await;
}
