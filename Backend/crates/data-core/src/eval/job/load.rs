use std::collections::{BTreeMap, BTreeSet};
use std::error::Error;
use std::fmt;

use chrono::{DateTime, Duration, NaiveDate, Utc};
use rust_decimal::Decimal;
use serde_json::Value;
use sqlx::PgConnection;
use sqlx::types::Uuid;

use super::evaluate::SubjectKey;
use super::facts::{AccountTrustFacts, CohortDay, DeliveryDay, SubjectFacts};
use super::trust::{WatermarkDay, account_facts};
use super::window::EvalWindow;
use crate::eval::label::{Label, UnknownLabel};
use crate::eval::score::{CohortAge, Level, Os};
use crate::eval::trust::SpendRevision;
use crate::metrics::{COUNTED_SHARES_JOIN, counted_revenue_sql};

#[derive(Debug)]
pub enum LoadError {
    Database(sqlx::Error),
    // A stored text the schema does not allow; the check constraints make this unreachable unless schema and code
    // drift.
    UnknownValue { column: &'static str, value: String },
    BadLabel(UnknownLabel),
    BadId(String),
}

impl fmt::Display for LoadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Database(error) => write!(f, "evaluation load failed: {error}"),
            Self::UnknownValue { column, value } => write!(f, "evaluation load read an unknown {column} '{value}'"),
            Self::BadLabel(error) => write!(f, "evaluation load read a bad label: {error}"),
            Self::BadId(value) => write!(f, "evaluation load read a bad id '{value}'"),
        }
    }
}

impl Error for LoadError {}

impl From<sqlx::Error> for LoadError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

fn parse_os(text: &str) -> Result<Os, LoadError> {
    match text {
        "android" => Ok(Os::Android),
        "ios" => Ok(Os::Ios),
        _ => Err(LoadError::UnknownValue {
            column: "os",
            value: text.to_owned(),
        }),
    }
}

fn parse_level(text: &str) -> Result<Level, LoadError> {
    match text {
        "campaign" => Ok(Level::Campaign),
        "creative" => Ok(Level::Creative),
        _ => Err(LoadError::UnknownValue {
            column: "level",
            value: text.to_owned(),
        }),
    }
}

fn parse_cohort_age(text: &str) -> Result<CohortAge, LoadError> {
    [
        CohortAge::D0,
        CohortAge::D1,
        CohortAge::D3,
        CohortAge::D7,
        CohortAge::D14,
        CohortAge::D30,
    ]
    .into_iter()
    .find(|age| age.as_str() == text)
    .ok_or_else(|| LoadError::UnknownValue {
        column: "cohort_primary_age",
        value: text.to_owned(),
    })
}

fn uuids(ids: &[String]) -> Result<Vec<Uuid>, LoadError> {
    ids.iter()
        .map(|id| id.parse::<Uuid>().map_err(|_| LoadError::BadId(id.clone())))
        .collect()
}

// One row of `apps`: an App is one Store ID on one OS, so the OS of the Evaluation scope is the App's own.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppRow {
    pub app_id: String,
    pub os: Os,
    pub monetization: String,
    pub cohort_age: CohortAge,
}

// An App without monetization (one discovered from a Campaign and not set up yet) is evaluated as an iaa App for now:
// the counted revenue already counts only its ad revenue (ADR 0011), so the Score and the Gates read the same figures
// the Campaign list shows. Setting its monetization later changes the weights of a Formula Version made after that.
pub async fn load_apps(connection: &mut PgConnection, only: Option<&[Uuid]>) -> Result<Vec<AppRow>, LoadError> {
    let rows: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT id::text, os, coalesce(monetization, 'iaa'), cohort_primary_age FROM apps \
         WHERE ($1::uuid[] IS NULL OR id = ANY($1)) ORDER BY id",
    )
    .bind(only)
    .fetch_all(connection)
    .await?;
    rows.into_iter()
        .map(|(app_id, os, monetization, age)| {
            Ok(AppRow {
                app_id,
                os: parse_os(&os)?,
                monetization,
                cohort_age: parse_cohort_age(&age)?,
            })
        })
        .collect()
}

#[derive(Debug, Clone, PartialEq)]
pub struct FormulaRow {
    pub id: String,
    pub weights: Value,
    pub thresholds: Value,
}

// The Formula Version in force for an App and OS: the App's own active one, else the active default of its OS (a version
// with no App). Each is unique by an index, and the App's own wins by the ordering.
pub async fn load_active_formula(
    connection: &mut PgConnection,
    app_id: &str,
    os: Os,
) -> Result<Option<FormulaRow>, LoadError> {
    let row: Option<(String, Value, Value)> = sqlx::query_as(
        "SELECT id::text, weights, thresholds FROM formula_versions \
         WHERE (app_id = $1::uuid OR app_id IS NULL) AND os = $2 AND status = 'active' \
         ORDER BY app_id NULLS LAST LIMIT 1",
    )
    .bind(app_id)
    .bind(os.as_str())
    .fetch_optional(connection)
    .await?;
    Ok(row.map(|(id, weights, thresholds)| FormulaRow {
        id,
        weights,
        thresholds,
    }))
}

// A Formula Version by id, whatever its status: an Evaluation names the version it was made under, and a later one may
// have replaced it since.
pub async fn load_formula_by_id(connection: &mut PgConnection, id: &str) -> Result<Option<FormulaRow>, LoadError> {
    let row: Option<(String, Value, Value)> =
        sqlx::query_as("SELECT id::text, weights, thresholds FROM formula_versions WHERE id = $1::uuid")
            .bind(id)
            .fetch_optional(connection)
            .await?;
    Ok(row.map(|(id, weights, thresholds)| FormulaRow {
        id,
        weights,
        thresholds,
    }))
}

// Creates and activates the Formula Version an App and OS evaluate under when nobody has set one. It is a system
// version (created_by NULL); a person's version made later in Settings retires it like any other.
pub async fn insert_default_formula(
    connection: &mut PgConnection,
    app_id: &str,
    os: Os,
    weights: &Value,
    thresholds: &Value,
) -> Result<FormulaRow, LoadError> {
    let id: String = sqlx::query_scalar(
        "INSERT INTO formula_versions (app_id, os, weights, thresholds, status) \
         VALUES ($1::uuid, $2, $3, $4, 'active') RETURNING id::text",
    )
    .bind(app_id)
    .bind(os.as_str())
    .bind(weights)
    .bind(thresholds)
    .fetch_one(connection)
    .await?;
    Ok(FormulaRow {
        id,
        weights: weights.clone(),
        thresholds: thresholds.clone(),
    })
}

type DeliveryRow = (
    String,
    String,
    NaiveDate,
    Decimal,
    i64,
    i64,
    Option<i64>,
    Option<i64>,
    Option<i64>,
);

fn delivery_day(row: &DeliveryRow) -> DeliveryDay {
    DeliveryDay {
        date: row.2,
        spend_usd: row.3,
        impressions: row.4,
        link_clicks: row.5,
        click_through_installs: row.6,
        view_through_installs: row.7,
        hook_views: row.8,
    }
}

type WatermarkRow = (String, NaiveDate, i64, bool, Option<DateTime<Utc>>);

type CohortRow = (
    String,
    String,
    NaiveDate,
    Option<i64>,
    Option<Decimal>,
    Option<Decimal>,
    Option<Decimal>,
    Option<Decimal>,
    Option<Decimal>,
);

fn cohort_day(row: &CohortRow) -> Result<CohortDay, LoadError> {
    let retained = match row.7 {
        Some(users) => Some(i64::try_from(users.round()).map_err(|_| LoadError::UnknownValue {
            column: "retention",
            value: users.to_string(),
        })?),
        None => None,
    };
    Ok(CohortDay {
        install_date: row.2,
        attributed_installs: row.3,
        ad_rev: row.4,
        iap_rev: row.5,
        sub_rev: row.6,
        counted_rev: row.8,
        retained_users: retained,
    })
}

// UNVERIFIED(SPK-002): retention is read as retained users per Cohort Age, summed over a day's rows.
// A figure summed over the rows of a day is only known when every row has it.
fn cohort_sums() -> String {
    let counted = counted_revenue_sql("$5");
    format!(
        "CASE WHEN bool_or(f.attributed_installs IS NULL) THEN NULL ELSE sum(f.attributed_installs) END::bigint, \
         CASE WHEN bool_or((f.ad_rev ->> $5) IS NULL) THEN NULL ELSE sum((f.ad_rev ->> $5)::numeric) END, \
         CASE WHEN bool_or((f.iap_rev ->> $5) IS NULL) THEN NULL ELSE sum((f.iap_rev ->> $5)::numeric) END, \
         CASE WHEN bool_or((f.sub_rev ->> $5) IS NULL) THEN NULL ELSE sum((f.sub_rev ->> $5)::numeric) END, \
         CASE WHEN bool_or((f.retention ->> $5) IS NULL) THEN NULL ELSE sum((f.retention ->> $5)::numeric) END, \
         CASE WHEN bool_or({counted} IS NULL) THEN NULL ELSE sum({counted}) END"
    )
}

// Every Campaign and Creative of one App and OS that has delivery in the lookback, with what its Evaluation reads: the
// daily delivery, the Cohort days at the Cohort Age, the Ad Accounts it runs on and the Scores of its earlier
// Evaluations. "Has Spend in cohort_max_window_days" is the rule of FR-EVA-02.
pub async fn load_subjects(
    connection: &mut PgConnection,
    app: &AppRow,
    window: &EvalWindow,
) -> Result<Vec<SubjectFacts>, LoadError> {
    let from = window.earliest();
    let to = window.eval_date;
    let campaign_delivery: Vec<DeliveryRow> = sqlx::query_as(
        "SELECT campaign_id::text, platform_code, reporting_date, spend_usd, impressions, link_clicks, \
                click_through_installs, view_through_installs, hook_views \
         FROM agg_campaign_daily \
         WHERE app_id = $1::uuid AND os = $2 AND reporting_date BETWEEN $3 AND $4 \
         ORDER BY campaign_id, reporting_date",
    )
    .bind(&app.app_id)
    .bind(app.os.as_str())
    .bind(from)
    .bind(to)
    .fetch_all(&mut *connection)
    .await?;
    let creative_delivery: Vec<DeliveryRow> = sqlx::query_as(
        "SELECT creative_id::text, platform_code, reporting_date, spend_usd, impressions, link_clicks, \
                click_through_installs, view_through_installs, hook_views \
         FROM agg_creative_daily \
         WHERE app_id = $1::uuid AND os = $2 AND reporting_date BETWEEN $3 AND $4 \
         ORDER BY creative_id, platform_code, reporting_date",
    )
    .bind(&app.app_id)
    .bind(app.os.as_str())
    .bind(from)
    .bind(to)
    .fetch_all(&mut *connection)
    .await?;

    let campaign_cohort: Vec<CohortRow> = sqlx::query_as(&format!(
        "SELECT f.campaign_id::text, ''::text, f.install_date, {} \
         FROM fact_cohort_daily f {COUNTED_SHARES_JOIN} \
         WHERE f.app_id = $1::uuid AND f.os = $2 AND NOT f.is_skan AND f.install_date BETWEEN $3 AND $4 \
         GROUP BY f.campaign_id, f.install_date",
        cohort_sums()
    ))
    .bind(&app.app_id)
    .bind(app.os.as_str())
    .bind(from)
    .bind(to)
    .bind(app.cohort_age.as_str())
    .fetch_all(&mut *connection)
    .await?;
    let creative_cohort: Vec<CohortRow> = sqlx::query_as(&format!(
        "SELECT f.creative_id::text, c.platform_code, f.install_date, {} \
         FROM fact_cohort_daily f {COUNTED_SHARES_JOIN} JOIN campaigns c ON c.id = f.campaign_id \
         WHERE f.app_id = $1::uuid AND f.os = $2 AND NOT f.is_skan AND f.creative_id IS NOT NULL \
           AND f.install_date BETWEEN $3 AND $4 \
         GROUP BY f.creative_id, c.platform_code, f.install_date",
        cohort_sums()
    ))
    .bind(&app.app_id)
    .bind(app.os.as_str())
    .bind(from)
    .bind(to)
    .bind(app.cohort_age.as_str())
    .fetch_all(&mut *connection)
    .await?;

    let mut subjects: BTreeMap<SubjectKey, SubjectFacts> = BTreeMap::new();
    for (level, rows) in [
        (Level::Campaign, &campaign_delivery),
        (Level::Creative, &creative_delivery),
    ] {
        for row in rows {
            let key = SubjectKey {
                level,
                subject_id: row.0.clone(),
                platform_code: row.1.clone(),
            };
            subjects
                .entry(key)
                .or_insert_with(|| SubjectFacts {
                    level,
                    subject_id: row.0.clone(),
                    platform_code: row.1.clone(),
                    ad_account_ids: Vec::new(),
                    delivery: Vec::new(),
                    cohort: Vec::new(),
                    past_scores: Vec::new(),
                })
                .delivery
                .push(delivery_day(row));
        }
    }
    subjects.retain(|_, facts| {
        facts
            .delivery
            .iter()
            .any(|day| day.date >= window.lookback_start() && day.spend_usd > Decimal::ZERO)
    });

    let mut cohort_of: BTreeMap<(Level, String), Vec<(String, CohortDay)>> = BTreeMap::new();
    for (level, rows) in [(Level::Campaign, &campaign_cohort), (Level::Creative, &creative_cohort)] {
        for row in rows {
            cohort_of
                .entry((level, row.0.clone()))
                .or_default()
                .push((row.1.clone(), cohort_day(row)?));
        }
    }
    for (key, facts) in &mut subjects {
        if let Some(days) = cohort_of.get(&(key.level, key.subject_id.clone())) {
            // A Campaign belongs to one Ad Platform, so only a Creative (which runs on several) is split by platform.
            facts.cohort.extend(
                days.iter()
                    .filter(|(platform, _)| key.level == Level::Campaign || *platform == key.platform_code)
                    .map(|(_, day)| *day),
            );
        }
    }
    attach_accounts(connection, app, &mut subjects).await?;
    attach_past_scores(connection, app, window, &mut subjects).await?;
    Ok(subjects.into_values().collect())
}

fn first_key(level: Level, subject_id: &str) -> SubjectKey {
    SubjectKey {
        level,
        subject_id: subject_id.to_owned(),
        platform_code: String::new(),
    }
}

async fn attach_accounts(
    connection: &mut PgConnection,
    app: &AppRow,
    subjects: &mut BTreeMap<SubjectKey, SubjectFacts>,
) -> Result<(), LoadError> {
    let campaigns: Vec<String> = subjects
        .keys()
        .filter(|key| key.level == Level::Campaign)
        .map(|key| key.subject_id.clone())
        .collect();
    let rows: Vec<(String, String)> =
        sqlx::query_as("SELECT id::text, ad_account_id::text FROM campaigns WHERE id = ANY($1)")
            .bind(uuids(&campaigns)?)
            .fetch_all(&mut *connection)
            .await?;
    for (campaign_id, account_id) in rows {
        for (key, facts) in subjects.range_mut(first_key(Level::Campaign, &campaign_id)..) {
            if key.level != Level::Campaign || key.subject_id != campaign_id {
                break;
            }
            facts.ad_account_ids.push(account_id.clone());
        }
    }

    let creatives: Vec<String> = subjects
        .keys()
        .filter(|key| key.level == Level::Creative)
        .map(|key| key.subject_id.clone())
        .collect();
    let rows: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT DISTINCT pm.creative_id::text, c.platform_code, c.ad_account_id::text \
         FROM ads a \
         JOIN campaigns c ON c.id = a.campaign_id \
         JOIN platform_media pm ON pm.id = a.platform_media_id \
         WHERE pm.creative_id = ANY($1) AND c.app_id = $2::uuid",
    )
    .bind(uuids(&creatives)?)
    .bind(&app.app_id)
    .fetch_all(&mut *connection)
    .await?;
    for (creative_id, platform_code, account_id) in rows {
        let key = SubjectKey {
            level: Level::Creative,
            subject_id: creative_id,
            platform_code,
        };
        if let Some(facts) = subjects.get_mut(&key) {
            facts.ad_account_ids.push(account_id);
        }
    }
    Ok(())
}

// The Scores of the Evaluations the subject already has inside the Good Time Ratio window, oldest first, one per day
// run (a day without a Score is a None).
async fn attach_past_scores(
    connection: &mut PgConnection,
    app: &AppRow,
    window: &EvalWindow,
    subjects: &mut BTreeMap<SubjectKey, SubjectFacts>,
) -> Result<(), LoadError> {
    let rows: Vec<(String, String, String, Option<Decimal>)> = sqlx::query_as(
        "SELECT level, subject_id::text, platform_code, score FROM evaluations \
         WHERE app_id = $1::uuid AND os = $2 AND eval_date >= $3 AND eval_date < $4 \
         ORDER BY eval_date",
    )
    .bind(&app.app_id)
    .bind(app.os.as_str())
    .bind(window.score_history_start())
    .bind(window.eval_date)
    .fetch_all(connection)
    .await?;
    for (level, subject_id, platform_code, score) in rows {
        let key = SubjectKey {
            level: parse_level(&level)?,
            subject_id,
            platform_code,
        };
        if let Some(facts) = subjects.get_mut(&key) {
            facts.past_scores.push(score);
        }
    }
    Ok(())
}

// The Label of the latest Evaluation of each subject before the eval date: yesterday's Label of spec 7.5, the same
// meaning as label::previous_label, read for the whole scope at once.
pub async fn load_previous_labels(
    connection: &mut PgConnection,
    app: &AppRow,
    eval_date: NaiveDate,
) -> Result<BTreeMap<SubjectKey, Label>, LoadError> {
    let rows: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT DISTINCT ON (level, subject_id, platform_code) level, subject_id::text, platform_code, label \
         FROM evaluations \
         WHERE app_id = $1::uuid AND os = $2 AND eval_date < $3 \
         ORDER BY level, subject_id, platform_code, eval_date DESC",
    )
    .bind(&app.app_id)
    .bind(app.os.as_str())
    .bind(eval_date)
    .fetch_all(connection)
    .await?;
    rows.into_iter()
        .map(|(level, subject_id, platform_code, label)| {
            Ok((
                SubjectKey {
                    level: parse_level(&level)?,
                    subject_id,
                    platform_code,
                },
                label.parse::<Label>().map_err(LoadError::BadLabel)?,
            ))
        })
        .collect()
}

// Watermark, Spend and revision figures for every Ad Account the subjects run on.
pub async fn load_account_trust(
    connection: &mut PgConnection,
    subjects: &[SubjectFacts],
    window: &EvalWindow,
    as_of: DateTime<Utc>,
) -> Result<BTreeMap<String, AccountTrustFacts>, LoadError> {
    let account_ids: Vec<String> = subjects
        .iter()
        .flat_map(|facts| facts.ad_account_ids.iter().cloned())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    if account_ids.is_empty() {
        return Ok(BTreeMap::new());
    }
    let ids = uuids(&account_ids)?;
    let from = window.window_start().min(window.eval_date - Duration::days(7));
    let to = window.window_end().max(window.eval_date);
    // A pull that fetched the same payload publishes nothing and only moves checked_at, so the last sync is the later of
    // the two: an account that spends nothing new is checked, not stale.
    let watermarks: Vec<WatermarkRow> = sqlx::query_as(
        "SELECT ad_account_id::text, reporting_date, \
                (count(*) FILTER (WHERE status = 'ok'))::bigint, bool_or(hourly_unavailable), \
                max(greatest(last_synced_at, checked_at)) FILTER (WHERE status = 'ok') \
         FROM ingestion_watermarks \
         WHERE kind = 'delivery' AND ad_account_id = ANY($1) AND reporting_date BETWEEN $2 AND $3 \
         GROUP BY ad_account_id, reporting_date",
    )
    .bind(&ids)
    .bind(from)
    .bind(to)
    .fetch_all(&mut *connection)
    .await?;
    let revision_from = window.revision_start();
    let spend: Vec<(String, Decimal)> = sqlx::query_as(
        "SELECT c.ad_account_id::text, sum(a.spend_usd) \
         FROM agg_campaign_daily a JOIN campaigns c ON c.id = a.campaign_id \
         WHERE c.ad_account_id = ANY($1) AND a.reporting_date BETWEEN $2 AND $3 \
         GROUP BY c.ad_account_id",
    )
    .bind(&ids)
    .bind(revision_from)
    .bind(window.eval_date)
    .fetch_all(&mut *connection)
    .await?;
    let revisions: Vec<(String, Decimal, Decimal)> = sqlx::query_as(
        "SELECT ad_account_id::text, old_spend_usd, new_spend_usd FROM spend_revisions \
         WHERE ad_account_id = ANY($1) AND reporting_date BETWEEN $2 AND $3 ORDER BY id",
    )
    .bind(&ids)
    .bind(revision_from)
    .bind(window.eval_date)
    .fetch_all(&mut *connection)
    .await?;

    let mut accounts = BTreeMap::new();
    for account_id in account_ids {
        let days: Vec<WatermarkDay> = watermarks
            .iter()
            .filter(|row| row.0 == account_id)
            .map(|row| WatermarkDay {
                date: row.1,
                ok_hours: u32::try_from(row.2).unwrap_or(u32::MAX),
                hourly_unavailable: row.3,
                last_synced_at: row.4,
            })
            .collect();
        let revision_spend = spend
            .iter()
            .find(|row| row.0 == account_id)
            .map_or(Decimal::ZERO, |row| row.1);
        let account_revisions: Vec<SpendRevision> = revisions
            .iter()
            .filter(|row| row.0 == account_id)
            .map(|row| SpendRevision {
                old_spend_usd: row.1,
                new_spend_usd: row.2,
            })
            .collect();
        accounts.insert(
            account_id,
            account_facts(&days, window, as_of, revision_spend, account_revisions),
        );
    }
    Ok(accounts)
}
