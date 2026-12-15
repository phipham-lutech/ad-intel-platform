use std::collections::HashMap;

use axum::Json;
use axum::extract::State;
use chrono::{Days, NaiveDate};
use contracts::analytics_cohort_curve_v1::{AnalyticsCohortCurve, AnalyticsCohortCurveQuery, CohortPoint};
use contracts::common_v1::{CohortAge, Level};
use sqlx::PgPool;

use super::AnalyticsState;
use super::cohort::{self, AGES, CohortCell, Subject, age_days};
use super::delivery::{self, DeliveryCell};
use super::error::ApiError;
use super::figures::Figures;
use super::input::{Body, Scope, Window, parse_uuid};
use super::output;
use super::overview::schema_version;
use crate::metrics::{COUNTED_REVENUE, RevenueKind};
use crate::writer::config::reporting_today;

pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsCohortCurveQuery>,
) -> Result<Json<AnalyticsCohortCurve>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, query.os, query.platform_code.as_ref())?;
    let id = parse_uuid(&query.subject_id, "subject_id")?;
    let subject = match query.level {
        Level::Campaign => Subject::Campaign(id),
        Level::Creative => Subject::Creative(id),
    };
    let points = if scope.is_empty() {
        Vec::new()
    } else {
        let today = reporting_today((state.clock)());
        points(&state.pool, &scope, window, subject, today).await?
    };
    Ok(Json(AnalyticsCohortCurve {
        schema_version: schema_version()?,
        points: output::list(points)?,
    }))
}

// The six points of a curve: for each Cohort Age the revenue the Cohorts of the range had reached, over the Spend of
// their install days. No Delivery and no Cohort row at all (the subject is unknown, outside the App Scope, or has not
// run) gives no points rather than six empty ones.
pub async fn points(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    subject: Subject,
    today: NaiveDate,
) -> Result<Vec<CohortPoint>, ApiError> {
    let spend = async {
        match subject {
            Subject::Campaign(id) => {
                let days = delivery::campaign_by_day(pool, scope, window, id).await?;
                let mut total = DeliveryCell::EMPTY;
                days.iter().for_each(|day| total.merge(&day.cell));
                Ok::<_, ApiError>((!days.is_empty()).then_some(total))
            }
            Subject::Creative(id) => delivery::creative_total(pool, scope, window, id).await,
        }
    };
    let (spend, ages) = tokio::try_join!(spend, cohort::curve(pool, scope, window, subject))?;
    if spend.is_none() && ages.is_empty() {
        return Ok(Vec::new());
    }
    let delivery_cell = spend.unwrap_or(DeliveryCell::EMPTY);
    let by_age: HashMap<&str, &CohortCell> = ages.iter().map(|row| (row.age.as_str(), &row.cell)).collect();
    let latest_install = ages.iter().filter_map(|row| row.cell.latest_install).max();
    AGES.iter()
        .map(|age| {
            let cell = by_age.get(age.as_str()).map(|cell| **cell).unwrap_or_default();
            point(*age, &delivery_cell, &cell, latest_install, today)
        })
        .collect()
}

fn point(
    age: CohortAge,
    delivery_cell: &DeliveryCell,
    cell: &CohortCell,
    latest_install: Option<NaiveDate>,
    today: NaiveDate,
) -> Result<CohortPoint, ApiError> {
    let figures = Figures::new(delivery_cell, cell);
    let totals = cell.totals();
    Ok(CohortPoint {
        cohort_age: age,
        spend_usd: output::money(figures.spend())?,
        attributed_installs: output::count(figures.installs())?,
        ad_rev: output::money_reading(totals.ad_revenue)?,
        iap_rev: output::money_reading(totals.iap_revenue)?,
        sub_rev: output::money_reading(totals.sub_revenue)?,
        total_rev: output::money_reading(totals.revenue(RevenueKind::All))?,
        counted_rev: output::money_reading(totals.revenue(COUNTED_REVENUE))?,
        roas: output::ratio(figures.roas())?,
        ltv: output::ratio(figures.ltv())?,
        matured: is_matured(latest_install, age, today),
    })
}

// Every Cohort of the range has reached the age when the newest install day plus the age is a day already over.
fn is_matured(latest_install: Option<NaiveDate>, age: CohortAge, today: NaiveDate) -> bool {
    let Some(latest) = latest_install else {
        return false;
    };
    let days = Days::new(u64::try_from(age_days(age)).unwrap_or(0));
    latest.checked_add_days(days).is_some_and(|reached| reached < today)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn a_cohort_has_reached_dx_once_the_day_dx_ends_is_over() {
        let today = day("2026-12-14");
        assert!(is_matured(Some(day("2026-12-06")), CohortAge::D7, today));
        assert!(!is_matured(Some(day("2026-12-07")), CohortAge::D7, today));
        assert!(is_matured(Some(day("2026-12-13")), CohortAge::D0, today));
        assert!(!is_matured(Some(day("2026-12-14")), CohortAge::D0, today));
        assert!(!is_matured(None, CohortAge::D0, today));
    }
}
