use std::fs;
use std::path::Path;

use data_core::eval::lift::{compute_and_store_lift, load_lift_samples};
use rust_decimal::Decimal;
use sqlx::postgres::PgPoolOptions;
use sqlx::types::chrono::NaiveDate;
use sqlx::{Executor, PgPool};

const APP_ID: &str = "00000000-0000-0000-0000-0000000000a1";
const FORMULA_ID: &str = "00000000-0000-0000-0000-0000000000f1";
const MIGRATIONS: [&str; 11] = [
    "20261213000100_create_apps_and_ad_platforms.sql",
    "20261213000110_create_credentials_and_ad_accounts.sql",
    "20261213000120_create_creatives_and_platform_media.sql",
    "20261213000300_create_iam_core.sql",
    "20261213000320_create_formula_versions.sql",
    "20261213000330_create_evaluations_and_label_history.sql",
    "20261213000340_create_naming_conventions.sql",
    "20261213000350_create_creative_attributes.sql",
    "20261213000360_create_lift_results.sql",
    "20261214170001_cat_004_allow_apps_without_monetization.sql",
    "20261214170002_cat_005_rename_apps_bundle_id_to_store_id.sql",
];

fn d(text: &str) -> Decimal {
    text.parse().unwrap()
}

fn day(text: &str) -> NaiveDate {
    NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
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
        let schema = format!("eva005_{}", std::process::id());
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

fn creative_id(index: usize) -> String {
    format!("00000000-0000-0000-0001-{index:012}")
}

struct Seeder<'a> {
    pool: &'a PgPool,
    next: usize,
}

impl Seeder<'_> {
    // One Creative with one Attribute reading and one Evaluation on `eval_date`; returns the Creative id.
    async fn creative(
        &mut self,
        eval_date: &str,
        label: &str,
        platform_only: bool,
        readings: &[(&str, &str, &str, &str, &str)],
    ) -> String {
        self.next += 1;
        let id = creative_id(self.next);
        sqlx::query("INSERT INTO creatives (id, display_name) VALUES ($1::uuid, $2)")
            .bind(&id)
            .bind(format!("creative {}", self.next))
            .execute(self.pool)
            .await
            .unwrap();
        for (attribute, value, source, confidence, _) in readings {
            sqlx::query(
                "INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence) \
                 VALUES ($1::uuid, $2, $3, $4, $5::numeric)",
            )
            .bind(&id)
            .bind(attribute)
            .bind(source)
            .bind(value)
            .bind(confidence)
            .execute(self.pool)
            .await
            .unwrap();
        }
        sqlx::query(
            "INSERT INTO evaluations (eval_date, level, subject_id, app_id, os, platform_code, cohort_age, \
             formula_version_id, peer_group_key, peer_size, label, platform_only, inputs_hash) \
             VALUES ($1, 'creative', $2::uuid, $3::uuid, 'android', 'meta', 'd7', $4::uuid, 'pg', 24, $5, $6, 'hash')",
        )
        .bind(day(eval_date))
        .bind(&id)
        .bind(APP_ID)
        .bind(FORMULA_ID)
        .bind(label)
        .bind(platform_only)
        .execute(self.pool)
        .await
        .unwrap();
        id
    }

    async fn many(&mut self, count: usize, label: &str, platform_only: bool, value: &str) {
        for _ in 0..count {
            self.creative(
                "2026-12-14",
                label,
                platform_only,
                &[("format", value, "enrichment", "0.95", "")],
            )
            .await;
        }
    }
}

type StoredRow = (
    String,
    String,
    i32,
    i32,
    Decimal,
    Decimal,
    Option<Decimal>,
    Option<Decimal>,
    Option<Decimal>,
);

async fn stored(pool: &PgPool, computed_on: &str) -> Vec<StoredRow> {
    sqlx::query_as(
        "SELECT basis, value, with_n, without_n, win_rate_with, win_rate_without, lift, ci_low, ci_high \
         FROM lift_results WHERE computed_on = $1 AND attribute = 'format' ORDER BY basis, value",
    )
    .bind(day(computed_on))
    .fetch_all(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn lift_is_computed_from_effective_attributes_per_basis_and_rerun_converges() {
    let Ok(url) = std::env::var("DATABASE_URL") else {
        eprintln!("DATABASE_URL is not set: skipping the Postgres lift store test");
        return;
    };
    let db = Isolated::open(&url).await;
    sqlx::query("INSERT INTO apps (id, store_id, os, name, monetization) VALUES ($1::uuid, 'com.example.puzzle', 'android', 'Puzzle', 'iaa')")
        .bind(APP_ID)
        .execute(&db.pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO formula_versions (id, app_id, os, weights, thresholds) VALUES ($1::uuid, $2::uuid, 'android', \
         '{\"rev\": 0.35, \"acq\": 0.20, \"conv\": 0.15, \"ret\": 0.10, \"stab\": 0.10, \"trust\": 0.10}', '{}')",
    )
    .bind(FORMULA_ID)
    .bind(APP_ID)
    .execute(&db.pool)
    .await
    .unwrap();

    let mut seed = Seeder {
        pool: &db.pool,
        next: 0,
    };
    // mmp: 24 ugc (10 winners) + 1 ugc through a manual override of an enrichment value (winner, so 11 of 25)
    // against 25 motion (5 winners): win rates 0.44 and 0.2
    seed.many(10, "winner", false, "ugc").await;
    seed.many(14, "underperform", false, "ugc").await;
    seed.creative(
        "2026-12-14",
        "winner",
        false,
        &[
            ("format", "motion", "enrichment", "0.95", ""),
            ("format", "ugc", "manual", "0.1", ""),
        ],
    )
    .await;
    seed.many(5, "winner", false, "motion").await;
    seed.many(20, "underperform", false, "motion").await;
    // not counted: still learning, a weak enrichment value hiding a confident ai one, another day
    seed.many(7, "learning", false, "ugc").await;
    for _ in 0..12 {
        seed.creative(
            "2026-12-14",
            "winner",
            false,
            &[
                ("format", "ugc", "enrichment", "0.5", ""),
                ("format", "ugc", "ai", "1", ""),
            ],
        )
        .await;
    }
    seed.creative(
        "2026-12-13",
        "winner",
        false,
        &[("format", "ugc", "enrichment", "1", "")],
    )
    .await;
    // platform_only: candidates win. 20 ugc (8 candidates) against 20 motion (2 candidates): 0.4 against 0.1
    seed.many(8, "candidate", true, "ugc").await;
    seed.many(12, "underperform", true, "ugc").await;
    seed.many(2, "candidate", true, "motion").await;
    seed.many(18, "underperform", true, "motion").await;
    // a platform_only app group with too few Creatives on one side: no row
    seed.creative(
        "2026-12-14",
        "candidate",
        true,
        &[("cta", "play_now", "manual", "1", "")],
    )
    .await;

    let mut connection = db.pool.acquire().await.unwrap();
    let samples = load_lift_samples(&mut connection, day("2026-12-14")).await.unwrap();
    drop(connection);
    assert_eq!(
        samples.len(),
        25 + 25 + 12 + 40 + 1,
        "learning Evaluations and other days are not loaded"
    );

    // a stale row of the same day (from an earlier run) is replaced, a row of another day is left alone
    sqlx::query(
        "INSERT INTO lift_results (computed_on, basis, app_id, os, platform_code, cohort_age, attribute, value, \
         with_n, without_n, win_rate_with, win_rate_without) \
         VALUES ('2026-12-14', 'mmp', $1::uuid, 'android', 'meta', 'd7', 'format', 'stale', 20, 20, 0.5, 0.5), \
                ('2026-12-13', 'mmp', $1::uuid, 'android', 'meta', 'd7', 'format', 'yesterday', 20, 20, 0.5, 0.5)",
    )
    .bind(APP_ID)
    .execute(&db.pool)
    .await
    .unwrap();

    for _ in 0..2 {
        let written = compute_and_store_lift(&db.pool, day("2026-12-14")).await.unwrap();
        assert_eq!(written, 4);
        let rows = stored(&db.pool, "2026-12-14").await;
        assert_eq!(rows.len(), 4);
        // Wilson(11/25) = [0.2689, 0.6290], Wilson(5/25) = [0.0897, 0.3608]
        assert_eq!(
            rows[0],
            (
                "mmp".to_owned(),
                "motion".to_owned(),
                25,
                25,
                d("0.2"),
                d("0.44"),
                Some(d("0.454545")),
                rows[0].7,
                rows[0].8
            )
        );
        let ugc = &rows[1];
        assert_eq!((ugc.0.as_str(), ugc.1.as_str(), ugc.2, ugc.3), ("mmp", "ugc", 25, 25));
        assert_eq!((ugc.4, ugc.5, ugc.6), (d("0.44"), d("0.2"), Some(d("2.2"))));
        let (low, high) = (ugc.7.unwrap(), ugc.8.unwrap());
        assert!(low < d("2.2") && d("2.2") < high);
        // the platform_only rows are their own rows, counted from candidates only
        let platform = &rows[3];
        assert_eq!(
            (platform.0.as_str(), platform.1.as_str(), platform.2, platform.3),
            ("platform_only", "ugc", 20, 20)
        );
        assert_eq!((platform.4, platform.5, platform.6), (d("0.4"), d("0.1"), Some(d("4"))));
        assert_eq!(
            stored(&db.pool, "2026-12-13").await.len(),
            1,
            "another day is untouched"
        );
    }
    db.close().await;
}
