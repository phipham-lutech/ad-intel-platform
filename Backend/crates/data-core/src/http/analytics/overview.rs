use std::collections::BTreeMap;

use axum::Json;
use axum::extract::State;
use chrono::{DateTime, NaiveDate, Utc};
use contracts::Int;
use contracts::analytics_overview_v1::{
    AnalyticsOverview, AnalyticsOverviewQuery, DailyPoint, Kpis, LabelChange, PlatformSplit,
};
use contracts::common_v1;
use rust_decimal::Decimal;
use sqlx::types::Uuid;
use sqlx::{FromRow, PgConnection};

use super::AnalyticsState;
use super::cohort::{self, CohortCell};
use super::delivery::{self, DAILY_SCOPE, DeliveryCell, with_scope};
use super::error::ApiError;
use super::figures::Figures;
use super::input::{Body, Scope, Window};
use super::output;
use crate::metrics::{Ratio, Reading};

const MAX_LABEL_CHANGES: i64 = 20;
const MAX_PLATFORMS: usize = 20;

pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsOverviewQuery>,
) -> Result<Json<AnalyticsOverview>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, query.os, query.platform_code.as_ref())?;
    if scope.is_empty() {
        return Ok(Json(empty()?));
    }
    let age = query.cohort_age;
    // Two connections and no more: the Cohort sums take about as long as the other four reads together, and a page that
    // takes one connection per read leaves none for the next person, whose page then answers 503.
    let cohorts = async {
        let mut connection = state.pool.acquire().await?;
        cohort::by_day_and_platform(&mut connection, &scope, window, age).await
    };
    let others = async {
        let mut connection = state.pool.acquire().await?;
        let delivered = delivery::by_day_and_platform(&mut connection, &scope, window).await?;
        let standing = standing(&mut connection, &scope, window).await?;
        let changes = label_changes(&mut connection, &scope, window).await?;
        let observed_at = cohorts_observed_at(&mut connection, &scope, window).await?;
        Ok::<_, ApiError>((delivered, standing, changes, observed_at))
    };
    let (cohorts, (delivered, standing, changes, observed_at)) = tokio::try_join!(cohorts, others)?;

    let mut days: BTreeMap<NaiveDate, (DeliveryCell, CohortCell)> = BTreeMap::new();
    let mut platforms: BTreeMap<String, (DeliveryCell, CohortCell)> = BTreeMap::new();
    let mut total = (DeliveryCell::EMPTY, CohortCell::default());
    for row in &delivered {
        days.entry(row.reporting_date).or_insert_with(blank).0.merge(&row.cell);
        platforms
            .entry(row.platform_code.clone())
            .or_insert_with(blank)
            .0
            .merge(&row.cell);
        total.0.merge(&row.cell);
    }
    for row in &cohorts {
        let cell = CohortCell::from(row.cell);
        // Installs of a day or platform without Delivery in range still count in the totals, not in the split.
        if let Some(day) = days.get_mut(&row.install_date) {
            day.1.merge(&cell);
        }
        if let Some(platform) = platforms.get_mut(&row.platform_code) {
            platform.1.merge(&cell);
        }
        total.1.merge(&cell);
    }

    let overall = Figures::new(&total.0, &total.1);
    let has_delivery = !delivered.is_empty();
    let trust = Ratio {
        numerator: Reading::from_option(standing.trust_weighted),
        denominator: Reading::from_option(standing.trust_spend),
    }
    .evaluate(Decimal::ONE);
    let kpis = Kpis {
        spend_usd: output::money(overall.spend())?,
        attributed_installs: if has_delivery {
            output::count(overall.installs())?
        } else {
            None
        },
        cpi: output::ratio(overall.cpi())?,
        roas: output::ratio(overall.roas())?,
        winners: output::count_i64(standing.winners)?,
        data_trust: output::percent_derived(trust),
        mmp_pending: has_delivery && (overall.mmp_pending() || standing.uncovered > 0),
    };

    let daily = days
        .iter()
        .map(|(date, (delivery_cell, cohort_cell))| {
            let figures = Figures::new(delivery_cell, cohort_cell);
            Ok(DailyPoint {
                date: output::calendar_date(*date)?,
                spend_usd: output::money(figures.spend())?,
                attributed_installs: output::count(figures.installs())?,
                roas: output::ratio(figures.roas())?,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;

    let mut split: Vec<(&String, &(DeliveryCell, CohortCell))> = platforms.iter().collect();
    split.sort_by(|a, b| b.1.0.spend_usd.cmp(&a.1.0.spend_usd).then_with(|| a.0.cmp(b.0)));
    let by_platform = split
        .into_iter()
        .take(MAX_PLATFORMS)
        .map(|(code, (delivery_cell, cohort_cell))| {
            let figures = Figures::new(delivery_cell, cohort_cell);
            Ok(PlatformSplit {
                platform_code: output::platform_code(code)?,
                spend_usd: output::money(figures.spend())?,
                attributed_installs: output::count(figures.installs())?,
                cpi: output::ratio(figures.cpi())?,
                roas: output::ratio(figures.roas())?,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;

    Ok(Json(AnalyticsOverview {
        schema_version: schema_version()?,
        data_as_of: output::timestamp(as_of(standing.delivered_at, observed_at).unwrap_or(DateTime::UNIX_EPOCH))?,
        kpis,
        daily: output::list(daily)?,
        by_platform: output::list(by_platform)?,
        label_changes: output::list(changes.into_iter().filter_map(LabelChangeRow::into_contract).collect())?,
    }))
}

fn blank() -> (DeliveryCell, CohortCell) {
    (DeliveryCell::EMPTY, CohortCell::default())
}

pub fn schema_version() -> Result<Int<1, 1>, ApiError> {
    Int::try_from(1).map_err(ApiError::contract)
}

// An empty App Scope sees nothing: no Spend, no rows, no pending flag. It never falls back to "every App".
fn empty() -> Result<AnalyticsOverview, ApiError> {
    Ok(AnalyticsOverview {
        schema_version: schema_version()?,
        data_as_of: output::timestamp(DateTime::UNIX_EPOCH)?,
        kpis: Kpis {
            spend_usd: output::money(Decimal::ZERO)?,
            attributed_installs: None,
            cpi: None,
            roas: None,
            winners: output::count_i64(0)?,
            data_trust: None,
            mmp_pending: false,
        },
        daily: output::list(Vec::new())?,
        by_platform: output::list(Vec::new())?,
        label_changes: output::list(Vec::new())?,
    })
}

#[derive(Debug, FromRow)]
struct Standing {
    winners: i64,
    trust_weighted: Option<Decimal>,
    trust_spend: Option<Decimal>,
    uncovered: i64,
    delivered_at: Option<DateTime<Utc>>,
}

// What the Campaigns with Delivery in range have in common, from one read of the rollup: three statements that each
// read it again took most of the time of this page.
// Winners and Data Trust come from the newest Evaluation of each on or before the last day. Data Trust is weighted by
// Spend: the weighted sum and the Spend are summed here, divided in Rust.
// `uncovered` counts the Campaigns with Spend that have no Cohort row at all in the range: Adjust has said nothing
// about them yet, so the installs and revenue of the range are not complete. Used for the Pending flag, never for a metric.
async fn standing(connection: &mut PgConnection, scope: &Scope, window: Window) -> Result<Standing, ApiError> {
    let sql = format!(
        "WITH active AS MATERIALIZED ( \
           SELECT d.campaign_id, sum(d.spend_usd) AS spend, max(d.updated_at) AS updated_at \
           FROM agg_campaign_daily d WHERE {DAILY_SCOPE} GROUP BY d.campaign_id), \
         latest AS ( \
           SELECT DISTINCT ON (e.subject_id) e.subject_id, e.label, e.data_trust \
           FROM evaluations e JOIN active a ON a.campaign_id = e.subject_id \
           WHERE e.level = 'campaign' AND e.app_id = ANY($1) AND e.eval_date <= $5 \
           ORDER BY e.subject_id, e.eval_date DESC), \
         judged AS ( \
           SELECT count(*) FILTER (WHERE l.label = 'winner') AS winners, \
                  sum(l.data_trust * a.spend) FILTER (WHERE l.data_trust IS NOT NULL) AS trust_weighted, \
                  sum(a.spend) FILTER (WHERE l.data_trust IS NOT NULL) AS trust_spend \
           FROM latest l JOIN active a ON a.campaign_id = l.subject_id) \
         SELECT j.winners, j.trust_weighted, j.trust_spend, \
                (SELECT count(*) FROM active a WHERE a.spend > 0 AND NOT EXISTS ( \
                   SELECT 1 FROM fact_cohort_daily f WHERE f.campaign_id = a.campaign_id \
                     AND f.install_date BETWEEN $4 AND $5 AND NOT f.is_skan)) AS uncovered, \
                (SELECT max(a.updated_at) FROM active a) AS delivered_at \
         FROM judged j"
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .fetch_one(connection)
        .await?)
}

#[derive(Debug, FromRow)]
struct LabelChangeRow {
    level: String,
    subject_id: Uuid,
    subject_name: Option<String>,
    platform_code: String,
    from_label: Option<String>,
    to_label: String,
    changed_on: NaiveDate,
}

impl LabelChangeRow {
    // A change whose Label or Level the contract does not know is skipped, never sent half-filled.
    fn into_contract(self) -> Option<LabelChange> {
        let id = self.subject_id;
        Some(LabelChange {
            level: output::closed(&self.level)?,
            subject_id: output::uuid(id).ok()?,
            subject_name: output::name::<512>(self.subject_name.as_deref().unwrap_or(""), &id.to_string()).ok()?,
            platform_code: output::platform_code(&self.platform_code).ok()?,
            from_label: match &self.from_label {
                Some(label) => Some(output::closed::<common_v1::Label>(label)?),
                None => None,
            },
            to_label: output::closed(&self.to_label)?,
            changed_on: output::calendar_date(self.changed_on).ok()?,
        })
    }
}

async fn label_changes(
    connection: &mut PgConnection,
    scope: &Scope,
    window: Window,
) -> Result<Vec<LabelChangeRow>, ApiError> {
    let sql = format!(
        "SELECT h.level, h.subject_id, \
                CASE h.level WHEN 'campaign' THEN c.name ELSE cr.display_name END AS subject_name, \
                h.platform_code, h.from_label, h.to_label, h.changed_on \
         FROM label_history h \
         LEFT JOIN campaigns c ON h.level = 'campaign' AND c.id = h.subject_id \
         LEFT JOIN creatives cr ON h.level = 'creative' AND cr.id = h.subject_id \
         WHERE h.app_id = ANY($1) AND ($2::text IS NULL OR h.os = $2) AND ($3::text IS NULL OR h.platform_code = $3) \
           AND h.changed_on BETWEEN $4 AND $5 \
         ORDER BY h.changed_on DESC, h.created_at DESC, h.id LIMIT {MAX_LABEL_CHANGES}"
    );
    Ok(with_scope(sqlx::query_as(&sql), scope, window)
        .fetch_all(connection)
        .await?)
}

// The newest write that feeds the answer: a rollup row or a Cohort row inside the range. None when nothing has been
// written, which the answer states as the epoch rather than pretending the data is fresh.
fn as_of(delivered_at: Option<DateTime<Utc>>, observed_at: Option<DateTime<Utc>>) -> Option<DateTime<Utc>> {
    delivered_at.max(observed_at)
}

async fn cohorts_observed_at(
    connection: &mut PgConnection,
    scope: &Scope,
    window: Window,
) -> Result<Option<DateTime<Utc>>, ApiError> {
    Ok(sqlx::query_scalar(
        "SELECT max(f.observed_at) FROM fact_cohort_daily f WHERE f.app_id = ANY($1) \
           AND ($2::text IS NULL OR f.os = $2) AND f.install_date BETWEEN $3 AND $4",
    )
    .bind(&scope.app_ids[..])
    .bind(scope.os)
    .bind(window.from)
    .bind(window.to)
    .fetch_one(connection)
    .await?)
}
