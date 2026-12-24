// Several events in one read of the stream, against a real Postgres: they share a transaction, end up where applying
// them one by one would, and an event that cannot be applied does not hold back the others. Also the incremental pass, which
// keeps the newest Reporting Date ahead of anything else.

mod rollup_support;
mod writer_support;

use std::sync::Arc;
use std::time::Duration;

use contracts::events_v1::Event;
use data_core::ingest::account::AccountContext;
use data_core::ingest::consumer::ConsumerSettings;
use data_core::ingest::memory_bus::MemoryBus;
use data_core::rollup::cache::MemoryCostExportCache;
use data_core::rollup::{EventConsumer, Rollup};
use rollup_support::*;
use sqlx::types::Uuid;
use writer_support::*;

const PUZZLE: &str = "com.example.puzzle";
const RACER: &str = "com.example.racer";
const DAY: &str = "2026-12-12";
const EARLIER: &str = "2026-12-11";

struct World {
    db: TestDb,
    account: AccountContext,
    puzzle: Uuid,
    racer: Uuid,
    rollup: Arc<Rollup>,
    cache: Arc<MemoryCostExportCache>,
    bus: Arc<MemoryBus>,
    consumer: Arc<EventConsumer>,
}

impl World {
    // Four Campaigns with Spend on two days, already rolled up: two without an App, two in the puzzle App.
    async fn seeded() -> Option<Self> {
        let url = database_url()?;
        let db = TestDb::create(&url, 6).await;
        let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
        let puzzle = db.seed_app(PUZZLE, "android").await;
        let racer = db.seed_app(RACER, "android").await;
        for (campaign, app) in [
            ("new-1", None),
            ("new-2", None),
            ("moved", Some(puzzle)),
            ("dropped", Some(puzzle)),
        ] {
            db.seed_campaign(&account, campaign, app).await;
        }
        let rows = vec![
            in_campaign(fact("ad-1", DAY, 10, "1"), "new-1"),
            in_campaign(fact("ad-1", EARLIER, 9, "2"), "new-1"),
            in_campaign(fact("ad-2", DAY, 10, "4"), "new-2"),
            in_campaign(fact("ad-3", DAY, 10, "8"), "moved"),
            in_campaign(fact("ad-4", DAY, 10, "16"), "dropped"),
            on_ios(in_campaign(fact("ad-5", DAY, 10, "32"), "new-2")),
        ];
        writer_at(&db, NOW)
            .write_batch(&batch(&account, "p1", "2026-12-13T09:50:00+07:00", rows), None)
            .await
            .unwrap();
        link_creative(&db, &account, "ad-1", "Hook A").await;
        link_creative(&db, &account, "ad-3", "Hook B").await;
        let (rollup, cache) = rollup(&db);
        let rollup = Arc::new(rollup);
        rollup.refresh_changed().await.unwrap();
        let bus = Arc::new(MemoryBus::new());
        let settings = ConsumerSettings {
            batch_size: 50,
            block: Duration::from_millis(1),
            claim_min_idle: Duration::from_millis(1),
            max_deliveries: 3,
            ..ConsumerSettings::default()
        };
        let consumer = Arc::new(EventConsumer::new(bus.clone(), rollup.clone(), settings));
        Some(Self {
            db,
            account,
            puzzle,
            racer,
            rollup,
            cache,
            bus,
            consumer,
        })
    }

    fn push(&self, event: &Event) {
        self.bus.push(&serde_json::to_string(event).unwrap());
    }

    async fn announce(&self, campaign: &str, previous: Option<Uuid>, app: Option<Uuid>) {
        assign_app(&self.db, campaign, app).await;
        let campaign = campaign_id(&self.db, campaign).await;
        self.push(&mapping_changed(campaign, previous, app));
    }

    async fn announce_both_new_campaigns(&self) {
        self.announce("new-1", None, Some(self.racer)).await;
        self.announce("new-2", None, Some(self.racer)).await;
    }

    async fn spend_on(&self, store_id: &str, day: &str) -> rust_decimal::Decimal {
        hourly_spend(&self.db)
            .await
            .into_iter()
            .filter(|(date, _, store, _)| date == day && store == store_id)
            .map(|(_, _, _, spend)| spend)
            .sum()
    }

    // A full rebuild from the facts finds nothing to correct.
    async fn assert_in_step_with_the_facts(&self) {
        let report = self.rollup.rebuild_dates(date(EARLIER), date(DAY)).await.unwrap();
        assert_eq!((report.facts_updated, report.rows_changed()), (0, 0));
    }
}

#[tokio::test]
async fn events_read_together_leave_every_rollup_in_step_with_the_facts() {
    let Some(world) = World::seeded().await else { return };
    let (puzzle, racer) = (world.puzzle, world.racer);
    world.announce_both_new_campaigns().await;
    world.announce("moved", Some(puzzle), Some(racer)).await;
    world.announce("dropped", Some(puzzle), None).await;
    world.push(&mapping_changed(Uuid::from_u128(7), None, Some(racer)));
    for _ in 0..3 {
        world.push(&spend_revised(&world.account, DAY, puzzle));
    }
    world.push(&spend_revised(&world.account, EARLIER, puzzle));
    let clears = world.cache.calls();

    let stats = world.consumer.tick().await.unwrap();

    assert_eq!(
        (stats.read, stats.acked, stats.left_pending, stats.dead_lettered),
        (9, 9, 0, 0)
    );
    assert_eq!(world.cache.calls() - clears, 2, "one transaction per kind of event");
    assert_eq!(world.spend_on(RACER, DAY).await, dec("45"));
    assert_eq!(world.spend_on(RACER, EARLIER).await, dec("2"));
    assert_eq!(world.spend_on(PUZZLE, DAY).await, dec("0"), "both its Campaigns left");
    let ios: Vec<_> = hourly(&world.db)
        .await
        .into_iter()
        .filter(|row| row.os == "ios")
        .collect();
    assert_eq!(ios.len(), 1, "a fact with an OS of its own keeps it");
    assert_eq!(ios[0].spend_usd, dec("32"));
    world.assert_in_step_with_the_facts().await;
    world.db.drop_database().await;
}

#[tokio::test]
async fn a_campaign_announced_twice_in_one_read_follows_its_committed_app() {
    let Some(world) = World::seeded().await else { return };
    world.announce("new-1", None, Some(world.puzzle)).await;
    world.announce("new-1", Some(world.puzzle), Some(world.racer)).await;

    let stats = world.consumer.tick().await.unwrap();

    assert_eq!(stats.acked, 2);
    assert_eq!(world.spend_on(RACER, DAY).await, dec("1"));
    assert_eq!(world.spend_on(PUZZLE, DAY).await, dec("24"));
    world.assert_in_step_with_the_facts().await;
    world.db.drop_database().await;
}

#[tokio::test]
async fn an_event_with_an_impossible_value_is_dead_lettered_and_the_others_are_applied() {
    let Some(world) = World::seeded().await else { return };
    world.announce_both_new_campaigns().await;
    world.push(&spend_revised(&world.account, "2026-02-31", world.puzzle));

    let stats = world.consumer.tick().await.unwrap();

    assert_eq!((stats.acked, stats.dead_lettered, stats.left_pending), (2, 1, 0));
    assert_eq!(world.bus.dead_letters()[0].1.code, "invalid_event_value");
    assert_eq!(world.spend_on(RACER, DAY).await, dec("37"));
    world.db.drop_database().await;
}

#[tokio::test]
async fn a_cache_that_fails_leaves_every_event_pending_and_the_next_delivery_clears_it() {
    let Some(world) = World::seeded().await else { return };
    world.announce_both_new_campaigns().await;
    let before = world.cache.generation(RACER);
    world.cache.set_failing(true);

    let first = world.consumer.tick().await.unwrap();

    assert_eq!((first.acked, first.left_pending), (0, 2));
    world.cache.set_failing(false);
    world.bus.make_pending_idle();
    let second = world.consumer.tick().await.unwrap();
    assert_eq!((second.claimed, second.acked, second.left_pending), (2, 2, 0));
    assert_eq!(world.cache.generation(RACER), before + 1);
    assert_eq!(world.spend_on(RACER, DAY).await, dec("37"));
    world.db.drop_database().await;
}

#[tokio::test]
async fn an_event_the_database_refuses_stays_pending_alone() {
    let Some(world) = World::seeded().await else { return };
    let refused = campaign_id(&world.db, "new-2").await;
    for statement in [
        format!(
            "CREATE FUNCTION refuse_move() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN \
             IF NEW.campaign_id = '{refused}' THEN RAISE EXCEPTION 'refused'; END IF; RETURN NEW; END $$"
        ),
        "CREATE TRIGGER refuse_move BEFORE UPDATE ON fact_delivery_hourly \
         FOR EACH ROW EXECUTE FUNCTION refuse_move()"
            .to_owned(),
    ] {
        sqlx::query(&statement).execute(&world.db.pool).await.unwrap();
    }
    world.announce_both_new_campaigns().await;

    let stats = world.consumer.tick().await.unwrap();

    assert_eq!((stats.acked, stats.left_pending), (1, 1));
    assert_eq!(world.spend_on(RACER, DAY).await, dec("1"), "new-1 alone");
    world.db.drop_database().await;
}

#[tokio::test]
async fn a_campaign_still_being_changed_does_not_hold_back_the_others() {
    let Some(world) = World::seeded().await else { return };
    world.announce("new-1", None, Some(world.racer)).await;
    let locked = campaign_id(&world.db, "new-2").await;
    let mut pending = world.db.pool.begin().await.unwrap();
    sqlx::query("UPDATE campaigns SET app_id = $2, app_mapping_source = 'manual' WHERE id = $1")
        .bind(locked)
        .bind(world.racer)
        .execute(&mut *pending)
        .await
        .unwrap();
    world.push(&mapping_changed(locked, None, Some(world.racer)));

    let consumer = world.consumer.clone();
    let tick = tokio::spawn(async move { consumer.tick().await.unwrap() });
    let mut waited = 0;
    while world.bus.acked().is_empty() {
        waited += 1;
        assert!(
            waited < 200,
            "the free Campaign was not applied while the other was locked"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(world.spend_on(RACER, DAY).await, dec("1"));
    pending.commit().await.unwrap();

    let stats = tick.await.unwrap();
    assert_eq!((stats.acked, stats.left_pending), (2, 0));
    assert_eq!(world.spend_on(RACER, DAY).await, dec("37"));
    world.assert_in_step_with_the_facts().await;
    world.db.drop_database().await;
}

#[tokio::test]
async fn the_newest_reporting_date_is_rolled_up_even_when_an_older_one_fails() {
    let Some(world) = World::seeded().await else { return };
    sqlx::query(&format!(
        "ALTER TABLE agg_campaign_daily ADD CONSTRAINT refuse_older CHECK (reporting_date >= '{DAY}') NOT VALID"
    ))
    .execute(&world.db.pool)
    .await
    .unwrap();
    let rows = vec![
        in_campaign(fact("ad-3", DAY, 11, "100"), "moved"),
        in_campaign(fact("ad-3", EARLIER, 11, "200"), "moved"),
    ];
    writer_at(&world.db, NOW)
        .write_batch(&batch(&world.account, "p2", "2026-12-13T09:55:00+07:00", rows), None)
        .await
        .unwrap();

    assert!(world.rollup.refresh_changed().await.is_err());

    assert_eq!(world.spend_on(PUZZLE, DAY).await, dec("124"));
    assert_eq!(world.spend_on(PUZZLE, EARLIER).await, dec("0"));
    sqlx::query("ALTER TABLE agg_campaign_daily DROP CONSTRAINT refuse_older")
        .execute(&world.db.pool)
        .await
        .unwrap();
    world.rollup.refresh_changed().await.unwrap();
    assert_eq!(
        world.spend_on(PUZZLE, EARLIER).await,
        dec("200"),
        "the failed pass did not move the watermark past the older date"
    );
    world.db.drop_database().await;
}

// A queue of moved Creative links that fills up again as fast as it is emptied, as media enrichment does.
async fn requeue_every_relink(db: &TestDb) {
    for statement in [
        "CREATE FUNCTION requeue() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN \
         INSERT INTO rollup_creative_relinks (creative_id, platform_media_id, ad_id) \
         VALUES (OLD.creative_id, OLD.platform_media_id, OLD.ad_id); RETURN OLD; END $$",
        "CREATE TRIGGER requeue AFTER DELETE ON rollup_creative_relinks FOR EACH ROW EXECUTE FUNCTION requeue()",
        "INSERT INTO rollup_creative_relinks (creative_id, platform_media_id) \
         SELECT creative_id, id FROM platform_media WHERE creative_id IS NOT NULL",
    ] {
        sqlx::query(statement).execute(&db.pool).await.unwrap();
    }
}

#[tokio::test]
async fn a_pass_ends_while_moved_creative_links_keep_coming_in() {
    let Some(world) = World::seeded().await else { return };
    requeue_every_relink(&world.db).await;

    tokio::time::timeout(Duration::from_secs(20), world.rollup.refresh_changed())
        .await
        .expect("the pass takes only the links queued when it started")
        .unwrap();

    world.db.drop_database().await;
}

#[tokio::test]
async fn the_newest_reporting_date_stays_fresh_while_a_long_pass_is_still_running() {
    let Some(world) = World::seeded().await else { return };
    // The pass stops at its last step, after its own rollup of the newest date, until the queue is released.
    let mut queue = world.db.pool.begin().await.unwrap();
    sqlx::query("LOCK TABLE rollup_creative_relinks IN ACCESS EXCLUSIVE MODE")
        .execute(&mut *queue)
        .await
        .unwrap();
    let rollup = world.rollup.clone();
    let pass = tokio::spawn(async move { rollup.refresh_changed_keeping_newest(Duration::from_millis(300)).await });
    tokio::time::sleep(Duration::from_millis(600)).await;
    let rows = vec![in_campaign(fact("ad-3", DAY, 11, "100"), "moved")];
    writer_at(&world.db, NOW)
        .write_batch(&batch(&world.account, "p2", "2026-12-13T09:55:00+07:00", rows), None)
        .await
        .unwrap();

    let mut waited = 0;
    while world.spend_on(PUZZLE, DAY).await != dec("124") {
        waited += 1;
        assert!(waited < 200, "the newest date waited for the running pass");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(!pass.is_finished());

    queue.commit().await.unwrap();
    pass.await.unwrap().unwrap();
    world.db.drop_database().await;
}
