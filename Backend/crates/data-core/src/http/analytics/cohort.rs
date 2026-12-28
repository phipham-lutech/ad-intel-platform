use chrono::{Days, NaiveDate};
use contracts::common_v1::CohortAge;
use rust_decimal::Decimal;
use sqlx::types::Uuid;
use sqlx::{FromRow, PgConnection, PgPool};

use super::delivery::{Query, scalar_with_scope, with_scope};
use super::error::ApiError;
use super::evaluation::UnitKey;
use super::input::{Lookback, Scope, Window};
use crate::metrics::{COUNTED_SHARES_JOIN, CohortTotals, Reading, counted_revenue_sql};

pub const AGES: [CohortAge; 6] = [
    CohortAge::D0,
    CohortAge::D1,
    CohortAge::D3,
    CohortAge::D7,
    CohortAge::D14,
    CohortAge::D30,
];

pub fn age_days(age: CohortAge) -> i64 {
    match age {
        CohortAge::D0 => 0,
        CohortAge::D1 => 1,
        CohortAge::D3 => 3,
        CohortAge::D7 => 7,
        CohortAge::D14 => 14,
        CohortAge::D30 => 30,
    }
}

// A Cohort has reached `age` once the UTC+7 day on which that age ends is over (install + age < today): d0 of today's
// installs is still accumulating, so it is not reached. The one rule behind the cohort curve and the daily reports.
pub fn age_reached(install_date: NaiveDate, age: CohortAge, today: NaiveDate) -> bool {
    install_date
        .checked_add_days(Days::new(u64::try_from(age_days(age)).unwrap_or(0)))
        .is_some_and(|reached| reached < today)
}

// The Adjust side of the numerators, summed over Cohort rows at one Cohort Age. SKAN rows are left out: SKAN postbacks
// are for reconciliation only (spec 7.5b) and never reach a metric. `$AGE` is replaced by the placeholder that holds
// the Cohort Age text.
fn sums(age: &str) -> String {
    let revenue = |column: &str, alias: &str| {
        format!(
            "count(*) FILTER (WHERE f.{column} ->> {age} IS NULL) AS {alias}_null, \
             sum((f.{column} ->> {age})::numeric) AS {alias}_rev"
        )
    };
    format!(
        "count(*) AS cohort_rows, count(*) FILTER (WHERE f.attributed_installs IS NULL) AS installs_null, \
         sum(f.attributed_installs) AS installs, {}, {}, {}, \
         count(*) FILTER (WHERE {counted} IS NULL) AS counted_null, sum({counted}) AS counted_rev, \
         max(f.install_date) AS latest_install",
        revenue("ad_rev", "ad"),
        revenue("iap_rev", "iap"),
        revenue("sub_rev", "sub"),
        counted = counted_revenue_sql(age),
    )
}

// The Cohort rows `scope` picks, with the money at one Cohort Age read out of its JSON once. Over every Campaign of a
// month that is half a million rows, and `sums` parses each amount four times there. OFFSET 0 keeps Postgres from
// folding the subquery back into the query around it, which would parse again on every use.
fn rows_at(columns: &str, scope: &str, age: &str) -> String {
    format!(
        "(SELECT f.install_date, f.app_id, {columns}, f.attributed_installs, (f.ad_rev ->> {age})::numeric AS ad, \
           (f.iap_rev ->> {age})::numeric AS iap, (f.sub_rev ->> {age})::numeric AS sub \
         FROM fact_cohort_daily f {scope} OFFSET 0)"
    )
}

// What the Cohort rows of one group say. A figure is Pending when no row exists or any row has not got it yet, and
// Zero only when every row confirmed it: a missing day is never counted as zero.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, FromRow)]
pub struct CohortCell {
    pub cohort_rows: i64,
    pub installs_null: i64,
    pub installs: Option<Decimal>,
    pub ad_null: i64,
    pub ad_rev: Option<Decimal>,
    pub iap_null: i64,
    pub iap_rev: Option<Decimal>,
    pub sub_null: i64,
    pub sub_rev: Option<Decimal>,
    pub counted_null: i64,
    pub counted_rev: Option<Decimal>,
    pub latest_install: Option<NaiveDate>,
}

impl CohortCell {
    pub fn merge(&mut self, other: &Self) {
        self.cohort_rows += other.cohort_rows;
        self.installs_null += other.installs_null;
        self.installs = add(self.installs, other.installs);
        self.ad_null += other.ad_null;
        self.ad_rev = add(self.ad_rev, other.ad_rev);
        self.iap_null += other.iap_null;
        self.iap_rev = add(self.iap_rev, other.iap_rev);
        self.sub_null += other.sub_null;
        self.sub_rev = add(self.sub_rev, other.sub_rev);
        self.counted_null += other.counted_null;
        self.counted_rev = add(self.counted_rev, other.counted_rev);
        self.latest_install = self.latest_install.max(other.latest_install);
    }

    pub fn has_rows(&self) -> bool {
        self.cohort_rows > 0
    }

    pub fn totals(&self) -> CohortTotals {
        let reading = |nulls: i64, sum: Option<Decimal>| {
            if self.cohort_rows == 0 || nulls > 0 {
                Reading::Pending
            } else {
                Reading::Known(sum.unwrap_or(Decimal::ZERO))
            }
        };
        CohortTotals {
            attributed_installs: reading(self.installs_null, self.installs),
            ad_revenue: reading(self.ad_null, self.ad_rev),
            iap_revenue: reading(self.iap_null, self.iap_rev),
            sub_revenue: reading(self.sub_null, self.sub_rev),
            counted_revenue: reading(self.counted_null, self.counted_rev),
        }
    }
}

fn add(left: Option<Decimal>, right: Option<Decimal>) -> Option<Decimal> {
    match (left, right) {
        (Some(a), Some(b)) => Some(a + b),
        (one, other) => one.or(other),
    }
}

// $1 App Scope, $2 OS, $3 Ad Platform, $4 and $5 install dates (the order of with_scope); the Ad Platform of a Cohort
// is the one of its Campaign.
const COHORT_SCOPE: &str = "f.app_id = ANY($1) AND ($2::text IS NULL OR f.os = $2) \
     AND ($3::text IS NULL OR c.platform_code = $3) AND f.install_date BETWEEN $4 AND $5 AND NOT f.is_skan";

#[derive(Debug, Clone, FromRow)]
pub struct CampaignCohort {
    pub campaign_id: Uuid,
    #[sqlx(flatten)]
    pub cell: CohortCell,
}

// Cohorts per Campaign. The Ad Platform is not filtered here: the caller reads the Campaigns Delivery already found
// for the Ad Platform and looks their Cohorts up by id, so the join to campaigns would only cost time.
// `only` reads the Cohorts of those Campaigns alone, through the Campaign index.
pub async fn campaigns(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    age: CohortAge,
    only: Option<&[Uuid]>,
) -> Result<Vec<CampaignCohort>, ApiError> {
    let picked = if only.is_some() {
        "AND f.campaign_id = ANY($6)"
    } else {
        ""
    };
    let sql = format!(
        "SELECT r.campaign_id, count(*) AS cohort_rows, \
                count(*) FILTER (WHERE r.attributed_installs IS NULL) AS installs_null, \
                sum(r.attributed_installs) AS installs, \
                count(*) FILTER (WHERE r.ad IS NULL) AS ad_null, sum(r.ad) AS ad_rev, \
                count(*) FILTER (WHERE r.iap IS NULL) AS iap_null, sum(r.iap) AS iap_rev, \
                count(*) FILTER (WHERE r.sub IS NULL) AS sub_null, sum(r.sub) AS sub_rev, \
                count(*) FILTER (WHERE r.counted IS NULL) AS counted_null, sum(r.counted) AS counted_rev, \
                max(r.install_date) AS latest_install \
         FROM (SELECT f.*, counted_revenue(f.ad, f.iap, f.sub, rs.iap_share, rs.sub_share) AS counted \
               FROM {} f {COUNTED_SHARES_JOIN} OFFSET 0) r \
         GROUP BY r.campaign_id",
        rows_at(
            "f.campaign_id",
            &format!(
                "WHERE f.app_id = ANY($1) AND ($2::text IS NULL OR f.os = $2) AND f.install_date BETWEEN $3 AND $4 \
                   AND NOT f.is_skan {picked}"
            ),
            "$5::text"
        )
    );
    let query: Query<'_, CampaignCohort> = sqlx::query_as(&sql)
        .bind(&scope.app_ids[..])
        .bind(scope.os)
        .bind(window.from)
        .bind(window.to)
        .bind(age.as_str());
    let query = match only {
        Some(ids) => query.bind(ids),
        None => query,
    };
    Ok(query.fetch_all(pool).await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct DayPlatformCohort {
    pub install_date: NaiveDate,
    pub platform_code: String,
    #[sqlx(flatten)]
    pub cell: CohortCell,
}

// Every Cohort row of the range, so the rows are summed per install day and App first: a share holds for a whole day of
// an App, and joining the few sums to it instead of each row takes half the time. A figure counted_revenue needs and
// one of the rows lacks leaves the counted revenue Pending, as it does row by row. The amount is rounded once per sum
// here and once per row in the other statements, a difference below one millionth of a dollar per row.
pub async fn by_day_and_platform(
    connection: &mut PgConnection,
    scope: &Scope,
    window: Window,
    age: CohortAge,
) -> Result<Vec<DayPlatformCohort>, ApiError> {
    let sql = format!(
        "SELECT f.install_date, f.platform_code, sum(f.cohort_rows)::bigint AS cohort_rows, \
                sum(f.installs_null)::bigint AS installs_null, sum(f.installs) AS installs, \
                sum(f.ad_null)::bigint AS ad_null, sum(f.ad) AS ad_rev, \
                sum(f.iap_null)::bigint AS iap_null, sum(f.iap) AS iap_rev, \
                sum(f.sub_null)::bigint AS sub_null, sum(f.sub) AS sub_rev, \
                sum(f.ad_null + CASE WHEN coalesce(rs.iap_share, 0) = 0 THEN 0 ELSE f.iap_null END \
                              + CASE WHEN coalesce(rs.sub_share, 0) = 0 THEN 0 ELSE f.sub_null END)::bigint \
                  AS counted_null, \
                sum(counted_revenue(f.ad, f.iap, f.sub, rs.iap_share, rs.sub_share)) AS counted_rev, \
                max(f.install_date) AS latest_install \
         FROM (SELECT r.install_date, r.app_id, r.platform_code, count(*) AS cohort_rows, \
                      count(*) FILTER (WHERE r.attributed_installs IS NULL) AS installs_null, \
                      sum(r.attributed_installs) AS installs, \
                      count(*) FILTER (WHERE r.ad IS NULL) AS ad_null, sum(r.ad) AS ad, \
                      count(*) FILTER (WHERE r.iap IS NULL) AS iap_null, sum(r.iap) AS iap, \
                      count(*) FILTER (WHERE r.sub IS NULL) AS sub_null, sum(r.sub) AS sub \
               FROM {} r GROUP BY r.install_date, r.app_id, r.platform_code) f {COUNTED_SHARES_JOIN} \
         GROUP BY f.install_date, f.platform_code",
        rows_at(
            "c.platform_code",
            &format!("JOIN campaigns c ON c.id = f.campaign_id WHERE {COHORT_SCOPE}"),
            "$6::text"
        )
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .bind(age.as_str())
        .fetch_all(connection)
        .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct DayCohort {
    pub install_date: NaiveDate,
    #[sqlx(flatten)]
    pub cell: CohortCell,
}

pub async fn campaign_by_day(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    age: CohortAge,
    campaign_id: Uuid,
) -> Result<Vec<DayCohort>, ApiError> {
    let sql = format!(
        "SELECT f.install_date, {} FROM fact_cohort_daily f {COUNTED_SHARES_JOIN} JOIN campaigns c ON c.id = f.campaign_id \
         WHERE {COHORT_SCOPE} AND f.campaign_id = $7 GROUP BY f.install_date",
        sums("$6::text")
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .bind(age.as_str())
        .bind(campaign_id)
        .fetch_all(pool)
        .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct CreativeCohort {
    pub creative_id: Uuid,
    pub platform_code: String,
    pub app_id: Uuid,
    pub os: String,
    #[sqlx(flatten)]
    pub cell: CohortCell,
}

// Cohorts Adjust broke down by Creative. Installs without a Creative match (creative_id NULL) belong to no Creative.
pub async fn creatives(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    age: CohortAge,
) -> Result<Vec<CreativeCohort>, ApiError> {
    let sql = format!(
        "SELECT f.creative_id, c.platform_code, f.app_id, f.os, {} FROM fact_cohort_daily f {COUNTED_SHARES_JOIN} \
         JOIN campaigns c ON c.id = f.campaign_id WHERE {COHORT_SCOPE} AND f.creative_id IS NOT NULL \
         GROUP BY f.creative_id, c.platform_code, f.app_id, f.os",
        sums("$6::text")
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .bind(age.as_str())
        .fetch_all(pool)
        .await?)
}

#[derive(Debug, Clone, FromRow)]
pub struct AgeCohort {
    pub age: String,
    #[sqlx(flatten)]
    pub cell: CohortCell,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Subject {
    Campaign(Uuid),
    Creative(Uuid),
}

// The same Cohort rows summed once per Cohort Age, for the curve of a Campaign or a Creative.
pub async fn curve(pool: &PgPool, scope: &Scope, window: Window, subject: Subject) -> Result<Vec<AgeCohort>, ApiError> {
    let (column, id) = match subject {
        Subject::Campaign(id) => ("campaign_id", id),
        Subject::Creative(id) => ("creative_id", id),
    };
    let sql = format!(
        "SELECT ages.age, {} FROM fact_cohort_daily f {COUNTED_SHARES_JOIN} JOIN campaigns c ON c.id = f.campaign_id \
         CROSS JOIN unnest($6::text[]) AS ages (age) WHERE {COHORT_SCOPE} AND f.{column} = $7 GROUP BY ages.age",
        sums("ages.age")
    );
    let ages: Vec<&str> = AGES.iter().map(|age| age.as_str()).collect();
    let query: Query<'_, AgeCohort> = with_scope(sqlx::query_as(&sql), scope, window);
    Ok(query.bind(ages).bind(id).fetch_all(pool).await?)
}

// Attributed Installs of a Campaign over the Evaluation job's lookback ending on the eval date: the input of Gate G3,
// over the same Cohort rows as the job.
pub async fn campaign_installs_until(
    pool: &PgPool,
    unit: &UnitKey,
    lookback: Lookback,
) -> Result<CohortCell, ApiError> {
    Ok(sqlx::query_as(
        "SELECT count(*) AS cohort_rows, count(*) FILTER (WHERE f.attributed_installs IS NULL) AS installs_null, \
                sum(f.attributed_installs) AS installs, 0::bigint AS ad_null, NULL::numeric AS ad_rev, \
                0::bigint AS iap_null, NULL::numeric AS iap_rev, 0::bigint AS sub_null, NULL::numeric AS sub_rev, \
                0::bigint AS counted_null, NULL::numeric AS counted_rev, max(f.install_date) AS latest_install \
         FROM fact_cohort_daily f \
         WHERE f.campaign_id = $1 AND f.app_id = $2 AND f.os = $3 AND f.install_date BETWEEN $4 AND $5 \
           AND NOT f.is_skan",
    )
    .bind(unit.subject_id)
    .bind(unit.app_id)
    .bind(&unit.os)
    .bind(lookback.from)
    .bind(lookback.until)
    .fetch_one(pool)
    .await?)
}

// Campaigns with Spend in the range that have no Cohort row at all in it: Adjust has said nothing about them yet, so
// the installs and revenue of the range are not complete. Used for the Pending flag, never for a metric.
pub async fn campaigns_without_cohort(
    connection: &mut PgConnection,
    scope: &Scope,
    window: Window,
) -> Result<i64, ApiError> {
    let sql = format!(
        "SELECT count(*) FROM (SELECT DISTINCT d.campaign_id FROM agg_campaign_daily d \
           WHERE {} AND d.spend_usd > 0) g \
         WHERE NOT EXISTS (SELECT 1 FROM fact_cohort_daily f WHERE f.campaign_id = g.campaign_id \
           AND f.install_date BETWEEN $4 AND $5 AND NOT f.is_skan)",
        super::delivery::DAILY_SCOPE
    );
    Ok(scalar_with_scope(sqlx::query_scalar(&sql), scope, window)
        .fetch_one(connection)
        .await?)
}
