use std::fs;
use std::path::Path;

use data_core::eval::label::{
    GateInputs, GateThresholds, Label, LabelInputs, LabelSubject, decide_label, previous_label, record_label_decision,
};
use data_core::eval::score::{CohortAge, Level, Os};
use data_core::metrics::{Derived, Reading};
use rust_decimal::Decimal;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use sqlx::types::chrono::NaiveDate;
use sqlx::{Executor, PgPool};

const APP_ID: &str = "00000000-0000-0000-0000-0000000000a1";
const FORMULA_ID: &str = "00000000-0000-0000-0000-0000000000f1";
const CAMPAIGN_ID: &str = "00000000-0000-0000-0000-0000000000c1";
const MIGRATIONS: [&str; 6] = [
    "20261213000100_create_apps_and_ad_platforms.sql",
    "20261213000300_create_iam_core.sql",
    "20261213000320_create_formula_versions.sql",
    "20261213000330_create_evaluations_and_label_history.sql",
    "20261214170001_cat_004_allow_apps_without_monetization.sql",
    "20261214170002_cat_005_rename_apps_bundle_id_to_store_id.sql",
];

fn d(text: &str) -> Decimal {
    text.parse().unwrap()
}

fn day(text: &str) -> NaiveDate {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
}

fn subject() -> LabelSubject {
    LabelSubject {
        level: Level::Campaign,
        subject_id: CAMPAIGN_ID.to_owned(),
        app_id: APP_ID.to_owned(),
        os: Os::Android,
        platform_code: "meta".to_owned(),
    }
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
    async fn open(url: &str) -> Self {
        let schema = format!("eva003_{}", std::process::id());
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
        Self { pool, admin, schema }
    }

    async fn close(self) {
        self.admin
            .execute(format!("DROP SCHEMA {} CASCADE", self.schema).as_str())
            .await
            .unwrap();
    }
}

async fn seed(pool: &PgPool, evaluations: &[(&str, &str)]) {
    sqlx::query("INSERT INTO apps (id, store_id, os, name, monetization) VALUES ($1::uuid, 'com.example.puzzle', 'android', 'Puzzle', 'iaa')")
        .bind(APP_ID)
        .execute(pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO formula_versions (id, app_id, os, weights, thresholds) VALUES ($1::uuid, $2::uuid, 'android', \
         '{\"rev\": 0.35, \"acq\": 0.20, \"conv\": 0.15, \"ret\": 0.10, \"stab\": 0.10, \"trust\": 0.10}', '{}')",
    )
    .bind(FORMULA_ID)
    .bind(APP_ID)
    .execute(pool)
    .await
    .unwrap();
    for (date, label) in evaluations {
        sqlx::query(
            "INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age, \
             formula_version_id, peer_group_key, peer_size, label, inputs_hash) \
             VALUES ($1, 'campaign', $2::uuid, $3::uuid, 'android', 'meta', 'd7', $4::uuid, 'pg', 24, $5, 'hash')",
        )
        .bind(day(date))
        .bind(CAMPAIGN_ID)
        .bind(APP_ID)
        .bind(FORMULA_ID)
        .bind(*label)
        .execute(pool)
        .await
        .unwrap();
    }
}

fn gates(data_trust: &str) -> GateInputs {
    GateInputs {
        active_days: 12,
        spend_usd: Reading::Known(d("6200")),
        installs: Reading::Known(d("800")),
        coverage: Derived::Value(d("97")),
        data_trust: Derived::Value(d(data_trust)),
        has_pending: false,
        good_time_ratio: Derived::Value(d("80")),
    }
}

fn decision(previous: Option<Label>, data_trust: &str) -> data_core::eval::label::LabelDecision {
    decide_label(
        &GateThresholds::spec_default(Os::Android, false),
        &LabelInputs {
            previous,
            cohort_age: CohortAge::D7,
            platform_only: false,
            peer_size: 24,
            score: Some(d("80")),
            gates: &gates(data_trust),
            daily: &[],
        },
    )
}

async fn history(pool: &PgPool) -> Vec<(Option<String>, String, NaiveDate, Value)> {
    sqlx::query_as("SELECT from_label, to_label, changed_on, reason FROM label_history ORDER BY changed_on")
        .fetch_all(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn label_history_stores_each_change_with_the_failed_gate_and_converges_on_rerun() {
    let Ok(url) = std::env::var("DATABASE_URL") else {
        eprintln!("DATABASE_URL is not set: skipping the Postgres label store test");
        return;
    };
    let db = Isolated::open(&url).await;
    seed(&db.pool, &[("2026-12-09", "winner"), ("2026-12-10", "winner")]).await;

    // yesterday's Label is the latest earlier Evaluation, and a subject never evaluated has none
    assert_eq!(
        previous_label(&db.pool, &subject(), day("2026-12-11")).await.unwrap(),
        Some(Label::Winner)
    );
    assert_eq!(
        previous_label(&db.pool, &subject(), day("2026-12-10")).await.unwrap(),
        Some(Label::Winner)
    );
    assert_eq!(
        previous_label(&db.pool, &subject(), day("2026-12-09")).await.unwrap(),
        None
    );

    // Data Trust 70 fails G4: the winner drops to candidate and the history names the Gate
    let dropped = decision(Some(Label::Winner), "70");
    assert!(
        record_label_decision(&db.pool, &subject(), day("2026-12-11"), &dropped)
            .await
            .unwrap()
    );
    let rows = history(&db.pool).await;
    assert_eq!(rows.len(), 1);
    let (from, to, changed_on, reason) = &rows[0];
    assert_eq!(
        (from.as_deref(), to.as_str(), *changed_on),
        (Some("winner"), "candidate", day("2026-12-11"))
    );
    assert_eq!(reason["failed_gates"], json!(["g4_trust"]));
    assert_eq!(reason["rule"], "good_score");

    // running the same day again does not add a second row
    assert!(
        record_label_decision(&db.pool, &subject(), day("2026-12-11"), &dropped)
            .await
            .unwrap()
    );
    assert_eq!(history(&db.pool).await.len(), 1);

    // a rerun whose data now keeps the winner a winner removes the stale row
    let kept = decision(Some(Label::Winner), "90");
    assert!(
        !record_label_decision(&db.pool, &subject(), day("2026-12-11"), &kept)
            .await
            .unwrap()
    );
    assert!(history(&db.pool).await.is_empty());

    // the first Label ever assigned has no from_label
    let first = decision(None, "90");
    assert!(
        record_label_decision(&db.pool, &subject(), day("2026-12-12"), &first)
            .await
            .unwrap()
    );
    let rows = history(&db.pool).await;
    assert_eq!(rows[0].0, None);
    assert_eq!(rows[0].1, "winner");

    db.close().await;
}
