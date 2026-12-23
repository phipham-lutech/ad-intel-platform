use std::fs;
use std::path::Path;
use std::sync::Arc;

use chrono::{DateTime, TimeZone, Utc};
use data_core::eval::job::{
    EvaluationListener, EvaluationRunner, PgEvaluationRunner, RunSettings, RunSummary, run_evaluation,
};
use data_core::ingest::bus::StreamBus;
use data_core::ingest::consumer::ConsumerSettings;
use data_core::ingest::events::{EventPublisher, RecordingEvents};
use data_core::ingest::memory_bus::MemoryBus;
use sqlx::postgres::PgPoolOptions;
use sqlx::types::chrono::NaiveDate;
use sqlx::{Executor, PgPool};

const APP_ID: &str = "00000000-0000-0000-0000-0000000000a1";
const ACCOUNT_ID: &str = "00000000-0000-0000-0000-0000000000b1";
const FORMULA_A: &str = "00000000-0000-0000-0000-0000000000f1";
const FORMULA_B: &str = "00000000-0000-0000-0000-0000000000f2";
const MIGRATIONS: [&str; 20] = [
    "20261213000100_create_apps_and_ad_platforms.sql",
    "20261213000110_create_credentials_and_ad_accounts.sql",
    "20261213000120_create_creatives_and_platform_media.sql",
    "20261213000130_create_campaigns_ad_sets_and_ads.sql",
    "20261213000210_create_fact_cohort_and_revenue_tables.sql",
    "20261213000220_create_rollup_tables.sql",
    "20261213000240_create_ingestion_operations_tables.sql",
    "20261213000300_create_iam_core.sql",
    "20261213000320_create_formula_versions.sql",
    "20261213000330_create_evaluations_and_label_history.sql",
    "20261213000340_create_naming_conventions.sql",
    "20261213000350_create_creative_attributes.sql",
    "20261213000360_create_lift_results.sql",
    "20261213000370_create_ai_and_insights.sql",
    "20261214170001_cat_004_allow_apps_without_monetization.sql",
    "20261214170002_cat_005_rename_apps_bundle_id_to_store_id.sql",
    "20261215090001_rev_001_add_counted_revenue.sql",
    "20261217100001_eva_001_add_evaluation_opportunity.sql",
    "20261221100003_formula_default_per_os.sql",
    "20261223100001_ing_010_watermark_checked_at.sql",
];
const WEIGHTS: &str = r#"{"rev": 0.35, "acq": 0.20, "conv": 0.15, "ret": 0.10, "stab": 0.10, "trust": 0.10}"#;

fn day(text: &str) -> NaiveDate {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

fn as_of() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, 14, 0, 30, 0).unwrap()
}

fn up_section(file: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../db/migrations")
        .join(file);
    let text = fs::read_to_string(&path).unwrap_or_else(|error| panic!("cannot read {}: {error}", path.display()));
    let after_up = text.split("-- migrate:up").nth(1).expect("migration has an up section");
    after_up
        .split("-- migrate:down")
        .next()
        .expect("migration has a down section")
        .to_owned()
}

// A private schema holding just the tables this test needs, built from the real migration files, so the test cannot
// touch the data of whoever owns the database.
struct Isolated {
    pool: PgPool,
    admin: PgPool,
    schema: String,
}

impl Isolated {
    async fn open(url: &str, tag: &str) -> Self {
        let schema = format!("eva004_{tag}_{}", std::process::id());
        let admin = PgPoolOptions::new().max_connections(1).connect(url).await.unwrap();
        admin
            .execute(format!("DROP SCHEMA IF EXISTS {schema} CASCADE").as_str())
            .await
            .unwrap();
        admin.execute(format!("CREATE SCHEMA {schema}").as_str()).await.unwrap();
        let search_path = format!("SET search_path TO {schema}, public");
        let pool = PgPoolOptions::new()
            .max_connections(2)
            .after_connect(move |connection, _| {
                let statement = search_path.clone();
                Box::pin(async move {
                    connection.execute(statement.as_str()).await?;
                    Ok(())
                })
            })
            .connect(url)
            .await
            .unwrap();
        for file in MIGRATIONS {
            sqlx::raw_sql(&up_section(file))
                .execute(&pool)
                .await
                .unwrap_or_else(|error| panic!("{file}: {error}"));
        }
        pool.execute(
            "CREATE TABLE fact_cohort_daily_test PARTITION OF fact_cohort_daily \
             FOR VALUES FROM ('2026-01-01') TO ('2027-01-01')",
        )
        .await
        .unwrap();
        Self { pool, admin, schema }
    }

    async fn close(self) {
        self.pool.close().await;
        self.admin
            .execute(format!("DROP SCHEMA {} CASCADE", self.schema).as_str())
            .await
            .unwrap();
    }
}

fn campaign_id(index: usize) -> String {
    format!("00000000-0000-0000-0001-{index:012}")
}

fn creative_id(index: usize) -> String {
    format!("00000000-0000-0000-0002-{index:012}")
}

async fn seed_base(pool: &PgPool, monetization: &str) {
    sqlx::query(
        "INSERT INTO apps (id, store_id, os, name, monetization) VALUES ($1::uuid, 'vn.demo', 'android', 'Demo', $2)",
    )
    .bind(APP_ID)
    .bind(monetization)
    .execute(pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO ad_accounts (id, platform_code, external_id, name, currency, timezone, is_tracked) \
         VALUES ($1::uuid, 'meta', 'act_1', 'Account', 'USD', 'Asia/Ho_Chi_Minh', true)",
    )
    .bind(ACCOUNT_ID)
    .execute(pool)
    .await
    .unwrap();
    // Every hour of every day the run reads is synced a few minutes before the event.
    sqlx::query(
        "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status, \
             last_synced_at) \
         SELECT 'meta', $1::uuid, d::date, h, 'delivery', 'ok', $2 \
         FROM generate_series('2026-11-01'::date, '2026-12-15'::date, interval '1 day') d, generate_series(0, 23) h",
    )
    .bind(ACCOUNT_ID)
    .bind(as_of() - chrono::Duration::minutes(10))
    .execute(pool)
    .await
    .unwrap();
}

async fn seed_formula(pool: &PgPool, id: &str, thresholds: &str) {
    sqlx::query(
        "INSERT INTO formula_versions (id, app_id, os, weights, thresholds, status) \
         VALUES ($1::uuid, $2::uuid, 'android', $3::jsonb, $4::jsonb, 'active')",
    )
    .bind(id)
    .bind(APP_ID)
    .bind(WEIGHTS)
    .bind(thresholds)
    .execute(pool)
    .await
    .unwrap();
}

// Five Campaigns on Meta from 1 Nov to 15 Dec: daily Spend 300, 50 installs, revenue per day 100 x rank, so rank 5 has
// the best ROAS.
async fn seed_campaigns(pool: &PgPool) {
    for rank in 1..=5_usize {
        let id = campaign_id(rank);
        sqlx::query(
            "INSERT INTO campaigns (id, platform_code, ad_account_id, external_id, app_id, name, status) \
             VALUES ($1::uuid, 'meta', $2::uuid, $3, $4::uuid, $3, 'ACTIVE')",
        )
        .bind(&id)
        .bind(ACCOUNT_ID)
        .bind(format!("ext-{rank}"))
        .bind(APP_ID)
        .execute(pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO agg_campaign_daily (reporting_date, campaign_id, app_id, os, platform_code, spend_usd, \
                 impressions, link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views) \
             SELECT d::date, $1::uuid, $2::uuid, 'android', 'meta', 300, 100000, 2000, 2000, 60, 5, 20000 \
             FROM generate_series('2026-11-01'::date, '2026-12-15'::date, interval '1 day') d",
        )
        .bind(&id)
        .bind(APP_ID)
        .execute(pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO fact_cohort_daily (install_date, campaign_id, app_id, os, attributed_installs, ad_rev, \
                 iap_rev, sub_rev, retention) \
             SELECT d::date, $1::uuid, $2::uuid, 'android', 45 + $3::int * 5, \
                    jsonb_build_object('d7', ($3::int * 100)::text), '{}', '{}', '{}' \
             FROM generate_series('2026-11-01'::date, '2026-12-15'::date, interval '1 day') d",
        )
        .bind(&id)
        .bind(APP_ID)
        .bind(i32::try_from(rank).unwrap())
        .execute(pool)
        .await
        .unwrap();
    }
}

// Five Creatives on Meta with Ad Platform delivery only: no Adjust Cohort rows, so they are platform-only.
async fn seed_platform_only_creatives(pool: &PgPool) {
    sqlx::query(
        "INSERT INTO campaigns (id, platform_code, ad_account_id, external_id, app_id, name, status) \
         VALUES ($1::uuid, 'meta', $2::uuid, 'ext-creatives', $3::uuid, 'creatives', 'ACTIVE')",
    )
    .bind(campaign_id(99))
    .bind(ACCOUNT_ID)
    .bind(APP_ID)
    .execute(pool)
    .await
    .unwrap();
    // The Campaign's own delivery is not Mapped to the App here, so it shows up as Ad Account Spend only.
    sqlx::query(
        "INSERT INTO agg_campaign_daily (reporting_date, campaign_id, platform_code, spend_usd) \
         SELECT d::date, $1::uuid, 'meta', 1500 \
         FROM generate_series('2026-11-01'::date, '2026-12-15'::date, interval '1 day') d",
    )
    .bind(campaign_id(99))
    .execute(pool)
    .await
    .unwrap();
    for rank in 1..=5_usize {
        let creative = creative_id(rank);
        let media = format!("00000000-0000-0000-0003-{rank:012}");
        sqlx::query("INSERT INTO creatives (id, display_name) VALUES ($1::uuid, $2)")
            .bind(&creative)
            .bind(format!("creative {rank}"))
            .execute(pool)
            .await
            .unwrap();
        sqlx::query(
            "INSERT INTO platform_media (id, platform_code, ad_account_id, external_ref, kind, creative_id) \
             VALUES ($1::uuid, 'meta', $2::uuid, $3, 'video', $4::uuid)",
        )
        .bind(&media)
        .bind(ACCOUNT_ID)
        .bind(format!("media-{rank}"))
        .bind(&creative)
        .execute(pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO ads (campaign_id, external_id, name, platform_media_id, status) \
             VALUES ($1::uuid, $2, $2, $3::uuid, 'ACTIVE')",
        )
        .bind(campaign_id(99))
        .bind(format!("ad-{rank}"))
        .bind(&media)
        .execute(pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO agg_creative_daily (reporting_date, creative_id, platform_code, app_id, os, spend_usd, \
                 impressions, link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views) \
             SELECT d::date, $1::uuid, 'meta', $2::uuid, 'android', 300, 100000, 2000, 2000, $3::bigint, 5, 20000 \
             FROM generate_series('2026-11-01'::date, '2026-12-15'::date, interval '1 day') d",
        )
        .bind(&creative)
        .bind(APP_ID)
        .bind(40 + i64::try_from(rank).unwrap() * 10)
        .execute(pool)
        .await
        .unwrap();
    }
}

async fn run(pool: &PgPool, date: &str) -> RunSummary {
    run_evaluation(pool, day(date), as_of(), None, &RunSettings::default())
        .await
        .unwrap()
}

async fn count(pool: &PgPool, sql: &str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(pool).await.unwrap()
}

fn database_url(test: &str) -> Option<String> {
    match std::env::var("DATABASE_URL") {
        Ok(url) => Some(url),
        Err(_) => {
            eprintln!("DATABASE_URL is not set: skipping the Postgres {test} test");
            None
        }
    }
}

#[tokio::test]
async fn running_a_day_again_does_not_add_records() {
    let Some(url) = database_url("daily evaluation") else {
        return;
    };
    let db = Isolated::open(&url, "rerun").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;

    let first = run(&db.pool, "2026-12-14").await;
    let rows: Vec<(String, String, Option<String>, String)> =
        sqlx::query_as("SELECT subject_id::text, label, score::text, inputs_hash FROM evaluations ORDER BY subject_id")
            .fetch_all(&db.pool)
            .await
            .unwrap();
    let created_at: Vec<chrono::DateTime<Utc>> =
        sqlx::query_scalar("SELECT created_at FROM evaluations ORDER BY subject_id")
            .fetch_all(&db.pool)
            .await
            .unwrap();
    let second = run(&db.pool, "2026-12-14").await;
    let third = run(&db.pool, "2026-12-14").await;

    assert_eq!(first.scopes_evaluated, 1);
    assert_eq!(first.evaluations, 5);
    assert_eq!((second.evaluations, third.evaluations), (5, 5));
    assert_eq!(count(&db.pool, "SELECT count(*) FROM evaluations").await, 5);
    assert_eq!(
        count(&db.pool, "SELECT count(DISTINCT subject_id) FROM evaluations").await,
        5
    );
    let after: Vec<(String, String, Option<String>, String)> =
        sqlx::query_as("SELECT subject_id::text, label, score::text, inputs_hash FROM evaluations ORDER BY subject_id")
            .fetch_all(&db.pool)
            .await
            .unwrap();
    assert_eq!(
        rows, after,
        "a re-run of the same day converges on the same rows and hashes"
    );
    let created_after: Vec<chrono::DateTime<Utc>> =
        sqlx::query_scalar("SELECT created_at FROM evaluations ORDER BY subject_id")
            .fetch_all(&db.pool)
            .await
            .unwrap();
    assert_eq!(created_at, created_after);
    // Every subject got its first label once: a re-run does not add label_history rows either.
    assert_eq!(count(&db.pool, "SELECT count(*) FROM label_history").await, 5);
    assert!(
        rows.iter().all(|row| row.2.is_some()),
        "a Peer Group of five is scored: {rows:?}"
    );
    let best: String = sqlx::query_scalar("SELECT subject_id::text FROM evaluations ORDER BY score DESC LIMIT 1")
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(best, campaign_id(5));
    db.close().await;
}

#[tokio::test]
async fn a_pull_that_found_the_payload_unchanged_keeps_the_data_fresh() {
    let Some(url) = database_url("daily evaluation") else {
        return;
    };
    let db = Isolated::open(&url, "checked").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;
    let trust = |pool: PgPool| async move {
        sqlx::query_scalar::<_, String>("SELECT data_trust::text FROM evaluations ORDER BY subject_id")
            .fetch_all(&pool)
            .await
            .unwrap()
    };
    run(&db.pool, "2026-12-14").await;
    let fresh = trust(db.pool.clone()).await;

    // The same account, last changed ten hours ago: an account that spent nothing new publishes nothing.
    sqlx::query("UPDATE ingestion_watermarks SET last_synced_at = $1")
        .bind(as_of() - chrono::Duration::hours(10))
        .execute(&db.pool)
        .await
        .unwrap();
    run(&db.pool, "2026-12-14").await;
    let stale = trust(db.pool.clone()).await;

    // Every pull since fetched the same payload, which only moves checked_at.
    sqlx::query("UPDATE ingestion_watermarks SET checked_at = $1")
        .bind(as_of() - chrono::Duration::minutes(10))
        .execute(&db.pool)
        .await
        .unwrap();
    run(&db.pool, "2026-12-14").await;
    let checked = trust(db.pool.clone()).await;

    assert_ne!(stale, fresh, "a ten hour old sync should lower Data Trust");
    assert_eq!(checked, fresh);
    db.close().await;
}

#[tokio::test]
async fn a_subject_missing_from_a_re_run_loses_its_rows_of_that_day() {
    let Some(url) = database_url("re-run convergence") else {
        return;
    };
    let db = Isolated::open(&url, "converge").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;

    run(&db.pool, "2026-12-13").await;
    run(&db.pool, "2026-12-14").await;
    // A Recommendation was shown for one Campaign's Evaluation of the day; it keeps pointing at that row.
    sqlx::query(
        "WITH run AS (INSERT INTO ai_runs (purpose, provider, model, prompt_version) \
             VALUES ('EVALUATION_EXPLAIN', 'test', 'test', 'v1') RETURNING id) \
         INSERT INTO recommendations (evaluation_id, ai_run_id, verdict) \
         SELECT e.id, run.id, 'hold' FROM evaluations e, run \
         WHERE e.eval_date = '2026-12-14' AND e.subject_id = $1::uuid",
    )
    .bind(campaign_id(4))
    .execute(&db.pool)
    .await
    .unwrap();
    // The Spend of two Campaigns is revised away, so a re-run of the day no longer finds them.
    sqlx::query("DELETE FROM agg_campaign_daily WHERE campaign_id = ANY($1::uuid[])")
        .bind(vec![campaign_id(4), campaign_id(5)])
        .execute(&db.pool)
        .await
        .unwrap();
    let again = run(&db.pool, "2026-12-14").await;

    assert_eq!(again.evaluations, 3);
    let day_rows = "SELECT count(*) FROM evaluations WHERE eval_date = '2026-12-14'";
    assert_eq!(
        count(&db.pool, day_rows).await,
        4,
        "the row a Recommendation points at is kept"
    );
    let gone = format!(
        "SELECT count(*) FROM evaluations WHERE eval_date = '2026-12-14' AND subject_id = '{}'",
        campaign_id(5)
    );
    assert_eq!(count(&db.pool, &gone).await, 0);
    let history = format!(
        "SELECT count(*) FROM label_history WHERE subject_id = '{}'",
        campaign_id(5)
    );
    assert_eq!(count(&db.pool, &history).await, 1, "the earlier day keeps its rows");
    assert_eq!(
        count(
            &db.pool,
            "SELECT count(*) FROM evaluations WHERE eval_date = '2026-12-13'"
        )
        .await,
        5
    );
    db.close().await;
}

#[tokio::test]
async fn a_new_formula_version_applies_from_the_next_evaluation_day() {
    let Some(url) = database_url("formula change") else {
        return;
    };
    let db = Isolated::open(&url, "formula").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;

    run(&db.pool, "2026-12-14").await;
    sqlx::query("UPDATE formula_versions SET status = 'retired' WHERE id = $1::uuid")
        .bind(FORMULA_A)
        .execute(&db.pool)
        .await
        .unwrap();
    seed_formula(&db.pool, FORMULA_B, r#"{"winner_min_days": 7, "good_score": 60}"#).await;
    let next = run(&db.pool, "2026-12-15").await;

    assert_eq!(next.evaluations, 5);
    let versions: Vec<(String, String)> =
        sqlx::query_as("SELECT eval_date::text, formula_version_id::text FROM evaluations GROUP BY 1, 2 ORDER BY 1")
            .fetch_all(&db.pool)
            .await
            .unwrap();
    assert_eq!(
        versions,
        vec![
            ("2026-12-14".to_owned(), FORMULA_A.to_owned()),
            ("2026-12-15".to_owned(), FORMULA_B.to_owned()),
        ]
    );
    assert_eq!(count(&db.pool, "SELECT count(*) FROM evaluations").await, 10);
    // The earlier day is left as it was computed: the old version is never rewritten.
    let earlier: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM evaluations WHERE eval_date = '2026-12-14' AND formula_version_id = $1::uuid",
    )
    .bind(FORMULA_A)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(earlier, 5);
    db.close().await;
}

#[tokio::test]
async fn evaluations_record_scores_gates_trust_and_the_label_history_reason() {
    let Some(url) = database_url("evaluation content") else {
        return;
    };
    let db = Isolated::open(&url, "content").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;

    run(&db.pool, "2026-12-14").await;

    let best: (String, String, String, String, i32, String, String, bool) = sqlx::query_as(
        "SELECT label, score::text, data_trust::text, cohort_age, peer_size, peer_group_key, gates::text, \
             platform_only FROM evaluations WHERE subject_id = $1::uuid",
    )
    .bind(campaign_id(5))
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(best.2, "100.00");
    assert_eq!(best.3, "d7");
    assert_eq!(best.4, 5);
    assert_eq!(best.5, format!("{APP_ID}|android|meta|d7|campaign"));
    assert!(!best.7);
    // Spend 4,500 of 15 days and 750 installs pass G1 to G3; one day of history leaves the Good Time Ratio to one day.
    assert!(best.6.contains("\"g1_days\": true"), "{}", best.6);
    assert!(best.6.contains("\"g2_spend\": true"), "{}", best.6);
    assert!(best.6.contains("\"g3_installs\": true"), "{}", best.6);
    assert!(best.6.contains("\"g4_trust\": true"), "{}", best.6);
    assert_eq!(best.0, "winner", "{best:?}");

    let worst: (String, String) =
        sqlx::query_as("SELECT label, score::text FROM evaluations WHERE subject_id = $1::uuid")
            .bind(campaign_id(1))
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(worst.0, "underperform", "{worst:?}");

    let reason: (String, Option<String>, String) =
        sqlx::query_as("SELECT to_label, from_label, reason->>'rule' FROM label_history WHERE subject_id = $1::uuid")
            .bind(campaign_id(1))
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(reason, ("underperform".to_owned(), None, "low_score".to_owned()));

    // Equal Spend in the Peer Group leaves everyone at headroom 50, and the flat daily ROAS never falls (momentum 100):
    // 0.5 x score + 0.3 x 50 + 0.2 x 100.
    let opportunity_matches: Vec<(bool,)> = sqlx::query_as(
        "SELECT opportunity = round(score * 0.5 + 35, 2) FROM evaluations WHERE level = 'campaign' ORDER BY subject_id",
    )
    .fetch_all(&db.pool)
    .await
    .unwrap();
    assert_eq!(opportunity_matches.len(), 5);
    assert!(opportunity_matches.iter().all(|row| row.0), "{opportunity_matches:?}");
    db.close().await;
}

#[tokio::test]
async fn a_spend_revision_older_than_a_week_still_counts_toward_revision_stability() {
    let Some(url) = database_url("revision window") else {
        return;
    };
    let db = Isolated::open(&url, "revwin").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;
    // T-18 on the eval day, inside the 30 day window and outside the old 7 day one: +4,500 over 30 days of 45,000.
    sqlx::query(
        "INSERT INTO spend_revisions (reporting_date, ad_account_id, old_spend_usd, new_spend_usd) \
         VALUES ('2026-11-26', $1::uuid, 1000, 5500)",
    )
    .bind(ACCOUNT_ID)
    .execute(&db.pool)
    .await
    .unwrap();

    run(&db.pool, "2026-12-14").await;

    let trust: String = sqlx::query_scalar("SELECT data_trust::text FROM evaluations WHERE subject_id = $1::uuid")
        .bind(campaign_id(5))
        .fetch_one(&db.pool)
        .await
        .unwrap();
    // 0.5 x 100 + 0.3 x 100 + 0.2 x 90
    assert_eq!(trust, "98.00");
    db.close().await;
}

#[tokio::test]
async fn creatives_without_adjust_rows_are_platform_only_and_never_winners() {
    let Some(url) = database_url("platform-only evaluation") else {
        return;
    };
    let db = Isolated::open(&url, "platform").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_platform_only_creatives(&db.pool).await;

    let summary = run(&db.pool, "2026-12-14").await;

    assert_eq!(summary.evaluations, 5);
    let rows: Vec<(String, bool, String, Option<String>)> =
        sqlx::query_as("SELECT level, platform_only, label, score::text FROM evaluations ORDER BY subject_id")
            .fetch_all(&db.pool)
            .await
            .unwrap();
    assert!(rows.iter().all(|row| row.0 == "creative" && row.1), "{rows:?}");
    assert!(
        rows.iter().all(|row| row.2 != "winner" && row.2 != "fatigued"),
        "{rows:?}"
    );
    assert!(rows.iter().all(|row| row.3.is_some()), "{rows:?}");
    db.close().await;
}

#[tokio::test]
async fn an_app_without_a_formula_version_gets_a_default_one_and_is_evaluated() {
    let Some(url) = database_url("default formula") else {
        return;
    };
    let db = Isolated::open(&url, "noformula").await;
    seed_base(&db.pool, "iaa").await;
    seed_campaigns(&db.pool).await;

    let first = run(&db.pool, "2026-12-14").await;
    let again = run(&db.pool, "2026-12-14").await;

    assert_eq!(first.scopes_evaluated, 1);
    assert_eq!(first.evaluations, 5);
    assert!(first.skipped.is_empty(), "{:?}", first.skipped);
    assert_eq!(again.scopes_evaluated, 1);
    assert_eq!(count(&db.pool, "SELECT count(*) FROM formula_versions").await, 1);
    let formula: (String, bool, String, String) = sqlx::query_as(
        "SELECT status, created_by IS NULL, weights->>'rev', thresholds->>'winner_min_spend_usd' FROM formula_versions",
    )
    .fetch_one(&db.pool)
    .await
    .unwrap();
    // An iaa App weighs revenue 0.40; five Campaigns each spent 4,500 or more, so the Spend bar stays at the 2,500 cap.
    assert_eq!(
        formula,
        ("active".to_owned(), true, "0.4".to_owned(), "2500".to_owned())
    );
    assert_eq!(
        count(
            &db.pool,
            "SELECT count(*) FROM evaluations e JOIN formula_versions f ON f.id = e.formula_version_id"
        )
        .await,
        5
    );
    db.close().await;
}

#[tokio::test]
async fn an_app_without_its_own_version_uses_the_default_of_its_os_and_its_own_version_wins() {
    let Some(url) = database_url("os default formula") else {
        return;
    };
    let db = Isolated::open(&url, "osdefault").await;
    seed_base(&db.pool, "iaa").await;
    seed_campaigns(&db.pool).await;
    sqlx::query(
        "INSERT INTO formula_versions (id, app_id, os, weights, thresholds, status) \
         VALUES ($1::uuid, NULL, 'android', $2::jsonb, '{\"winner_min_days\": 7}'::jsonb, 'active')",
    )
    .bind(FORMULA_A)
    .bind(WEIGHTS)
    .execute(&db.pool)
    .await
    .unwrap();

    let first = run(&db.pool, "2026-12-14").await;

    assert_eq!(first.evaluations, 5);
    assert_eq!(count(&db.pool, "SELECT count(*) FROM formula_versions").await, 1);
    let used: i64 = sqlx::query_scalar("SELECT count(*) FROM evaluations WHERE formula_version_id = $1::uuid")
        .bind(FORMULA_A)
        .fetch_one(&db.pool)
        .await
        .unwrap();
    assert_eq!(used, 5);

    seed_formula(&db.pool, FORMULA_B, r#"{"winner_min_days": 7, "good_score": 60}"#).await;
    run(&db.pool, "2026-12-15").await;
    let own: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM evaluations WHERE eval_date = '2026-12-15' AND formula_version_id = $1::uuid",
    )
    .bind(FORMULA_B)
    .fetch_one(&db.pool)
    .await
    .unwrap();
    assert_eq!(own, 5);
    db.close().await;
}

#[tokio::test]
async fn an_app_discovered_without_monetization_is_evaluated_as_iaa() {
    let Some(url) = database_url("app without monetization") else {
        return;
    };
    let db = Isolated::open(&url, "nomonetization").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;
    sqlx::query("UPDATE apps SET monetization = NULL")
        .execute(&db.pool)
        .await
        .unwrap();

    let summary = run(&db.pool, "2026-12-14").await;

    assert_eq!(summary.scopes_evaluated, 1);
    assert!(summary.evaluations > 0);
    assert_eq!(
        count(&db.pool, "SELECT count(*) FROM evaluations").await,
        i64::try_from(summary.evaluations).unwrap()
    );
    db.close().await;
}

async fn evidence_pack_reply(pool: &PgPool, apps: &[&str], evaluation_id: &str) -> (u16, serde_json::Value) {
    use axum::body::Body;
    use axum::http::{Request, header};
    use data_core::http::analytics::{AnalyticsState, router};
    use http_body_util::BodyExt;
    use tower::ServiceExt;

    let clock: data_core::writer::Clock = Arc::new(Utc::now);
    let state = AnalyticsState {
        pool: pool.clone(),
        clock,
        lookback_days: data_core::eval::job::DEFAULT_LOOKBACK_DAYS,
    };
    let body = serde_json::json!({"evaluation_id": evaluation_id, "app_ids": apps}).to_string();
    let request = Request::builder()
        .method("POST")
        .uri("/internal/analytics/evidence-pack")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::AUTHORIZATION, "Bearer test-token")
        .body(Body::from(body))
        .unwrap();
    let response = router(state, "test-token").oneshot(request).await.unwrap();
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null),
    )
}

#[tokio::test]
async fn the_evidence_pack_of_a_stored_evaluation_is_built_from_a_replay_of_its_scope() {
    let Some(url) = database_url("evidence pack") else {
        return;
    };
    let db = Isolated::open(&url, "evidencepack").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;
    run(&db.pool, "2026-12-14").await;
    let (evaluation_id, score, label): (String, Option<String>, String) = sqlx::query_as(
        "SELECT id::text, score::text, label FROM evaluations WHERE level = 'campaign' AND subject_id = $1::uuid",
    )
    .bind(campaign_id(1))
    .fetch_one(&db.pool)
    .await
    .unwrap();

    let (status, pack) = evidence_pack_reply(&db.pool, &[APP_ID], &evaluation_id).await;

    assert_eq!(status, 200, "{pack}");
    assert_eq!(pack["evaluation_id"], evaluation_id);
    assert_eq!(pack["formula_version_id"], FORMULA_A);
    assert_eq!(pack["subject"]["subject_id"], campaign_id(1));
    assert_eq!(pack["subject"]["eval_date"], "2026-12-14");
    assert_eq!(pack["gates"].as_array().unwrap().len(), 5);
    let facts = pack["facts"].as_array().unwrap();
    let value_of = |metric: &str| {
        facts
            .iter()
            .find(|fact| fact["metric"] == metric && fact["stat"] == "value")
            .unwrap_or_else(|| panic!("no {metric} fact in {pack}"))["value"]
            .clone()
    };
    assert_eq!(
        value_of("score").as_str().map(|text| text.parse::<f64>().unwrap()),
        score.map(|text| text.parse::<f64>().unwrap()),
    );
    assert!(
        value_of("spend_usd").is_string(),
        "the Spend the Gates saw is in the pack"
    );
    assert!(value_of("active_days").is_string());
    // The pack never carries the Label, the operator's opinion or a person (ADR 0005).
    assert!(
        pack.get("label").is_none() && pack["subject"].get("label").is_none(),
        "no Label in the pack of a {label}"
    );

    let (outside, _) = evidence_pack_reply(&db.pool, &["00000000-0000-0000-0000-0000000000e1"], &evaluation_id).await;
    assert_eq!(outside, 404, "an Evaluation outside the App Scope is not found");
    let (nobody, _) = evidence_pack_reply(&db.pool, &[], &evaluation_id).await;
    assert_eq!(nobody, 404, "an empty App Scope sees nothing");
    db.close().await;
}

#[tokio::test]
async fn a_label_change_on_a_later_day_adds_one_history_row_and_keeps_the_earlier_one() {
    let Some(url) = database_url("label history") else {
        return;
    };
    let db = Isolated::open(&url, "history").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;

    run(&db.pool, "2026-12-14").await;
    // The weakest Campaign now brings more installs and revenue than all the others, so it leads the Peer Group.
    sqlx::query(
        "UPDATE fact_cohort_daily SET ad_rev = jsonb_build_object('d7', '900'), attributed_installs = 200 \
         WHERE campaign_id = $1::uuid",
    )
    .bind(campaign_id(1))
    .execute(&db.pool)
    .await
    .unwrap();
    run(&db.pool, "2026-12-15").await;
    run(&db.pool, "2026-12-15").await;

    let history: Vec<(String, Option<String>, String)> = sqlx::query_as(
        "SELECT changed_on::text, from_label, to_label FROM label_history \
         WHERE subject_id = $1::uuid ORDER BY changed_on",
    )
    .bind(campaign_id(1))
    .fetch_all(&db.pool)
    .await
    .unwrap();
    assert_eq!(
        history,
        vec![
            ("2026-12-14".to_owned(), None, "underperform".to_owned()),
            (
                "2026-12-15".to_owned(),
                Some("underperform".to_owned()),
                "candidate".to_owned()
            ),
        ]
    );
    assert_eq!(count(&db.pool, "SELECT count(*) FROM evaluations").await, 10);
    db.close().await;
}

#[tokio::test]
async fn a_cohort_batch_event_writes_the_evaluations_once_even_when_it_arrives_twice() {
    let Some(url) = database_url("evaluation listener") else {
        return;
    };
    let db = Isolated::open(&url, "listener").await;
    seed_base(&db.pool, "iaa").await;
    seed_formula(&db.pool, FORMULA_A, r#"{"winner_min_days": 7}"#).await;
    seed_campaigns(&db.pool).await;
    let bus = Arc::new(MemoryBus::new());
    let events = Arc::new(RecordingEvents::default());
    let runner: Arc<dyn EvaluationRunner> = Arc::new(PgEvaluationRunner::new(db.pool.clone(), RunSettings::default()));
    let listener = EvaluationListener::new(
        Arc::clone(&bus) as Arc<dyn StreamBus>,
        runner,
        Arc::clone(&events) as Arc<dyn EventPublisher>,
        ConsumerSettings {
            batch_size: 10,
            block: std::time::Duration::from_millis(1),
            claim_min_idle: std::time::Duration::from_millis(1),
            max_deliveries: 3,
            ..ConsumerSettings::default()
        },
    );
    // 20:00 UTC on 14 Dec is 03:00 on 15 Dec in the Reporting timezone.
    let event = serde_json::json!({
        "schema_version": 1,
        "type": "cohort.batch.completed",
        "event_id": "00000000-0000-0000-0000-0000000000e1",
        "occurred_at": "2026-12-14T20:00:00.000Z",
        "batch": "cohort_maturity",
        "install_dates": {"from": "2026-12-01", "to": "2026-12-14"},
        "app_ids": [APP_ID],
    })
    .to_string();
    bus.push(&event);
    bus.push(&event);

    let stats = listener.tick().await.unwrap();

    assert_eq!(stats.acked, 2);
    assert_eq!(count(&db.pool, "SELECT count(*) FROM evaluations").await, 5);
    assert_eq!(
        count(
            &db.pool,
            "SELECT count(*) FROM evaluations WHERE eval_date = '2026-12-15'"
        )
        .await,
        5
    );
    // Both deliveries announce the same event, so its reader queues one ai-insights job.
    {
        let announced = events.published.lock().unwrap();
        let ids: Vec<_> = announced
            .iter()
            .map(|event| {
                let event = serde_json::to_value(event).unwrap();
                assert_eq!(event["type"], "evaluation.daily-completed");
                assert_eq!(event["eval_date"], "2026-12-15");
                event["event_id"].clone()
            })
            .collect();
        assert_eq!(ids.len(), 2);
        assert_eq!(ids[0], ids[1]);
    }
    db.close().await;
}
