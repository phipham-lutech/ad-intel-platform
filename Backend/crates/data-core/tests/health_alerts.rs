// Data Health detection of Unmapped and Orphan Campaigns (FR-EVA-05, spec 7.5b) against Postgres. Each kind keeps at
// most one open alert per subject, so a sweep that runs again changes nothing.

mod writer_support;

use chrono::NaiveDate;
use contracts::ingest_raw_v1::IngestRawKind;
use data_core::health::{orphan, sweep, unmapped};
use data_core::ingest::account::AccountContext;
use data_core::normalizers::adjust::{Unmatched, UnmatchedReason};
use sqlx::types::Uuid;
use writer_support::*;

struct World {
    db: TestDb,
    account: AccountContext,
}

async fn world() -> Option<World> {
    let url = database_url()?;
    let db = TestDb::create(&url, 2).await;
    let account = db.seed_account("meta", "act_1", "USD", "Asia/Ho_Chi_Minh").await;
    Some(World { db, account })
}

// A Campaign with one delivery row, inserted directly so that no writer alert exists beforehand.
async fn seed_spend(world: &World, campaign: Uuid, app: Option<Uuid>, ad: &str, spend: &str) {
    let ad_id: Uuid = sqlx::query_scalar(
        "INSERT INTO ads (campaign_id, external_id, name, status) VALUES ($1, $2, 'Test ad', 'ACTIVE') RETURNING id",
    )
    .bind(campaign)
    .bind(ad)
    .fetch_one(&world.db.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO fact_delivery_hourly (reporting_date, reporting_hour, ad_id, campaign_id, app_id, platform_code, \
         spend_original, original_currency, fx_rate_applied, spend_usd) \
         VALUES ('2026-12-12', 10, $1, $2, $3, 'meta', $4::numeric, 'USD', 1, $4::numeric)",
    )
    .bind(ad_id)
    .bind(campaign)
    .bind(app)
    .bind(spend)
    .execute(&world.db.pool)
    .await
    .unwrap();
}

async fn open_alerts(db: &TestDb, kind: &str) -> Vec<serde_json::Value> {
    sqlx::query_scalar("SELECT ref FROM data_health_alerts WHERE kind = $1 AND status = 'open' ORDER BY ref::text")
        .bind(kind)
        .fetch_all(&db.pool)
        .await
        .unwrap()
}

async fn all_alerts(db: &TestDb, kind: &str) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM data_health_alerts WHERE kind = $1")
        .bind(kind)
        .fetch_one(&db.pool)
        .await
        .unwrap()
}

fn unmatched(token: &str, campaign: &str, installs: Option<i64>, reason: UnmatchedReason) -> Unmatched {
    Unmatched {
        kind: IngestRawKind::Cohort,
        date: NaiveDate::from_ymd_opt(2026, 12, 12).unwrap(),
        adjust_app_token: token.to_owned(),
        campaign_external_id: campaign.to_owned(),
        creative_external_id: None,
        installs,
        reason,
    }
}

#[tokio::test]
async fn a_campaign_with_spend_and_no_app_raises_one_unmapped_alert_that_a_rerun_does_not_repeat() {
    let Some(world) = world().await else { return };
    let campaign = world.db.seed_campaign(&world.account, "camp-1", None).await;
    seed_spend(&world, campaign, None, "ad-1", "12.5").await;
    let mut conn = world.db.pool.acquire().await.unwrap();

    let first = unmapped::sweep(&mut conn).await.unwrap();
    let second = unmapped::sweep(&mut conn).await.unwrap();

    assert_eq!((first.opened, first.resolved), (1, 0));
    assert_eq!((second.opened, second.resolved), (0, 0));
    assert_eq!(
        open_alerts(&world.db, "unmapped_campaign").await,
        vec![serde_json::json!({ "campaign_id": campaign.to_string() })]
    );
    drop(conn);
    world.db.drop_database().await;
}

#[tokio::test]
async fn the_sweep_adopts_the_alert_the_writer_already_opened_instead_of_adding_a_second_one() {
    let Some(world) = world().await else { return };
    let writer = writer_at(&world.db, "2026-12-12T12:00:00+07:00");
    let pulled = batch(
        &world.account,
        "unknown-campaign",
        "2026-12-12T11:30:00+07:00",
        vec![fact("ad-1", "2026-12-12", 10, "30")],
    );
    writer.write_batch(&pulled, None).await.unwrap();
    assert_eq!(open_alerts(&world.db, "unmapped_campaign").await.len(), 1);
    let mut conn = world.db.pool.acquire().await.unwrap();

    let report = unmapped::sweep(&mut conn).await.unwrap();

    assert_eq!(report.opened, 0);
    assert_eq!(all_alerts(&world.db, "unmapped_campaign").await, 1);
    drop(conn);
    world.db.drop_database().await;
}

#[tokio::test]
async fn campaigns_that_have_an_app_or_no_spend_raise_nothing() {
    let Some(world) = world().await else { return };
    let app = world.db.seed_app("com.example.game", "android").await;
    let mapped = world.db.seed_campaign(&world.account, "camp-mapped", Some(app)).await;
    seed_spend(&world, mapped, Some(app), "ad-1", "10").await;
    let free = world.db.seed_campaign(&world.account, "camp-no-spend", None).await;
    seed_spend(&world, free, None, "ad-2", "0").await;
    world.db.seed_campaign(&world.account, "camp-no-rows", None).await;
    let mut conn = world.db.pool.acquire().await.unwrap();

    let report = unmapped::sweep(&mut conn).await.unwrap();

    assert_eq!((report.opened, report.resolved), (0, 0));
    assert_eq!(all_alerts(&world.db, "unmapped_campaign").await, 0);
    drop(conn);
    world.db.drop_database().await;
}

#[tokio::test]
async fn assigning_the_app_resolves_the_alert_and_losing_it_again_opens_a_new_one() {
    let Some(world) = world().await else { return };
    let app = world.db.seed_app("com.example.game", "android").await;
    let campaign = world.db.seed_campaign(&world.account, "camp-1", None).await;
    seed_spend(&world, campaign, None, "ad-1", "12.5").await;
    let mut conn = world.db.pool.acquire().await.unwrap();
    unmapped::sweep(&mut conn).await.unwrap();

    sqlx::query("UPDATE campaigns SET app_id = $1, app_mapping_source = 'manual' WHERE id = $2")
        .bind(app)
        .bind(campaign)
        .execute(&mut *conn)
        .await
        .unwrap();
    let resolved = unmapped::sweep(&mut conn).await.unwrap();
    assert_eq!((resolved.opened, resolved.resolved), (0, 1));
    assert!(open_alerts(&world.db, "unmapped_campaign").await.is_empty());

    sqlx::query("UPDATE campaigns SET app_id = NULL WHERE id = $1")
        .bind(campaign)
        .execute(&mut *conn)
        .await
        .unwrap();
    let reopened = unmapped::sweep(&mut conn).await.unwrap();
    assert_eq!((reopened.opened, reopened.resolved), (1, 0));
    assert_eq!(all_alerts(&world.db, "unmapped_campaign").await, 2);
    drop(conn);
    world.db.drop_database().await;
}

#[tokio::test]
async fn installs_that_match_no_campaign_raise_one_orphan_alert_per_adjust_campaign() {
    let Some(world) = world().await else { return };
    let mut conn = world.db.pool.acquire().await.unwrap();
    let rows = vec![
        unmatched("tok_a", "net-1", Some(4), UnmatchedReason::CampaignUnknown),
        unmatched("tok_a", "net-1", Some(9), UnmatchedReason::CampaignUnknown),
        unmatched("tok_a", "net-2", None, UnmatchedReason::CampaignUnknown),
        unmatched("tok_a", "net-3", Some(0), UnmatchedReason::CampaignUnknown),
        unmatched("tok_b", "net-1", Some(1), UnmatchedReason::UnknownAppToken),
    ];

    let first = orphan::record(&mut conn, &rows).await.unwrap();
    let second = orphan::record(&mut conn, &rows).await.unwrap();

    assert_eq!((first, second), (3, 0));
    let refs = open_alerts(&world.db, "orphan_campaign").await;
    assert_eq!(refs.len(), 3);
    assert!(refs.contains(&serde_json::json!({
        "adjust_app_token": "tok_a", "campaign_external_id": "net-1", "reason": "campaign_unknown"
    })));
    assert!(
        !refs
            .iter()
            .any(|reference| reference["campaign_external_id"] == "net-3")
    );
    drop(conn);
    world.db.drop_database().await;
}

#[tokio::test]
async fn an_orphan_alert_resolves_once_the_campaign_or_the_app_token_is_known() {
    let Some(world) = world().await else { return };
    let app = world.db.seed_app("com.example.game", "android").await;
    let mut conn = world.db.pool.acquire().await.unwrap();
    let rows = vec![
        unmatched("tok_a", "net-1", Some(4), UnmatchedReason::CampaignUnknown),
        unmatched("tok_a", "net-2", Some(4), UnmatchedReason::CampaignUnknown),
        unmatched("tok_new", "net-3", Some(4), UnmatchedReason::UnknownAppToken),
        unmatched("tok_a", "net-4", Some(4), UnmatchedReason::CampaignOfOtherApp),
    ];
    orphan::record(&mut conn, &rows).await.unwrap();
    assert_eq!(orphan::resolve_matched(&mut conn).await.unwrap(), 0);

    world.db.seed_campaign(&world.account, "net-1", None).await;
    let mapped = world.db.seed_campaign(&world.account, "camp-x", None).await;
    sqlx::query(
        "INSERT INTO adjust_campaign_map (campaign_id, adjust_network, adjust_campaign_key) VALUES ($1, 'n', 'net-2')",
    )
    .bind(mapped)
    .execute(&mut *conn)
    .await
    .unwrap();
    sqlx::query("INSERT INTO adjust_app_map (app_id, adjust_app_token) VALUES ($1, 'tok_new')")
        .bind(app)
        .execute(&mut *conn)
        .await
        .unwrap();

    assert_eq!(orphan::resolve_matched(&mut conn).await.unwrap(), 3);
    let left = open_alerts(&world.db, "orphan_campaign").await;
    assert_eq!(left.len(), 1);
    assert_eq!(left[0]["campaign_external_id"], "net-4");
    drop(conn);
    world.db.drop_database().await;
}

// Production holds tens of thousands of open Orphan alerts next to hundreds of thousands of Campaigns. Reading every
// Campaign once per alert kept one Postgres core busy for minutes in each sweep. The small work_mem stands in for the
// size of production, where the Campaigns no longer fit into one hash table.
#[tokio::test]
async fn thousands_of_orphan_alerts_do_not_read_every_campaign_each() {
    let Some(world) = world().await else { return };
    let mut conn = world.db.pool.acquire().await.unwrap();
    let account: Uuid = sqlx::query_scalar("SELECT id FROM ad_accounts WHERE external_id = 'act_1'")
        .fetch_one(&mut *conn)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status) \
         SELECT 'meta', $1, 'camp-' || n, 'Test campaign', 'ACTIVE' FROM generate_series(1, 40000) AS n",
    )
    .bind(account)
    .execute(&mut *conn)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO data_health_alerts (kind, ref) \
         SELECT 'orphan_campaign', jsonb_build_object('adjust_app_token', 'tok_a', 'reason', 'campaign_unknown', \
           'campaign_external_id', CASE WHEN n <= 10 THEN 'camp-' ELSE 'lost-' END || n) \
         FROM generate_series(1, 5000) AS n",
    )
    .execute(&mut *conn)
    .await
    .unwrap();
    sqlx::query("ANALYZE campaigns, data_health_alerts")
        .execute(&mut *conn)
        .await
        .unwrap();
    for setting in ["SET work_mem = '64kB'", "SET statement_timeout = '2s'"] {
        sqlx::query(setting).execute(&mut *conn).await.unwrap();
    }

    assert_eq!(orphan::resolve_matched(&mut conn).await.unwrap(), 10);
    drop(conn);
    world.db.drop_database().await;
}

#[tokio::test]
async fn one_sweep_closes_the_alerts_whose_cause_is_fixed_and_a_second_sweep_changes_nothing() {
    let Some(world) = world().await else { return };
    let app = world.db.seed_app("com.example.game", "android").await;
    let fixed = world.db.seed_campaign(&world.account, "camp-fixed", None).await;
    let still_unmapped = world.db.seed_campaign(&world.account, "camp-open", None).await;
    seed_spend(&world, fixed, None, "ad-fixed", "5").await;
    seed_spend(&world, still_unmapped, None, "ad-open", "7").await;
    let mut conn = world.db.pool.acquire().await.unwrap();
    orphan::record(
        &mut conn,
        &[
            unmatched("tok_a", "net-known", Some(4), UnmatchedReason::CampaignUnknown),
            unmatched("tok_a", "net-lost", Some(4), UnmatchedReason::CampaignUnknown),
        ],
    )
    .await
    .unwrap();
    drop(conn);
    sweep::sweep_once(&world.db.pool).await.unwrap();

    sqlx::query("UPDATE campaigns SET app_id = $1 WHERE id = $2")
        .bind(app)
        .bind(fixed)
        .execute(&world.db.pool)
        .await
        .unwrap();
    world.db.seed_campaign(&world.account, "net-known", Some(app)).await;
    let first = sweep::sweep_once(&world.db.pool).await.unwrap();
    let second = sweep::sweep_once(&world.db.pool).await.unwrap();

    assert_eq!(
        first,
        sweep::SweepReport {
            unmapped_opened: 0,
            unmapped_resolved: 1,
            orphan_resolved: 1
        }
    );
    assert_eq!(second, sweep::SweepReport::default());
    assert_eq!(
        open_alerts(&world.db, "unmapped_campaign").await,
        vec![serde_json::json!({ "campaign_id": still_unmapped.to_string() })]
    );
    let orphans = open_alerts(&world.db, "orphan_campaign").await;
    assert_eq!(orphans.len(), 1);
    assert_eq!(orphans[0]["campaign_external_id"], "net-lost");
    world.db.drop_database().await;
}
