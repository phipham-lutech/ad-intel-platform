use std::collections::{BTreeMap, BTreeSet};

use axum::Json;
use axum::extract::State;
use chrono::NaiveDate;
use contracts::analytics_daily_report_v1::{
    AnalyticsDailyReport, AnalyticsDailyReportQuery, CohortAgeRevenue, DailyRow,
};
use contracts::common_v1::Level;

use super::super::AnalyticsState;
use super::super::delivery;
use super::super::error::ApiError;
use super::super::input::{Body, Scope, Window, parse_uuid};
use super::super::output;
use super::super::overview::schema_version;
use super::cohort::{self, AgeCells, CohortSource, InstallDay};
use super::figures::{Tally, revenue_split};
use super::freshness::{HOURLY, freshness};
use super::platforms::ByPlatform;
use super::subject;
use crate::writer::config::reporting_today;

// POST /internal/analytics/daily-report: a Campaign or a Creative day by day. A Creative's Cohorts only exist once
// Adjust breaks installs down by Creative, so until then its installs and revenue are Pending.
pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsDailyReportQuery>,
) -> Result<Json<AnalyticsDailyReport>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, None, None)?;
    let subject_id = parse_uuid(&query.subject_id, "subject_id")?;
    if scope.is_empty() {
        return Err(ApiError::NotFound);
    }
    let pool = &state.pool;
    let today = reporting_today((state.clock)());
    let (head, source) = match query.level {
        Level::Campaign => (
            subject::campaign(pool, &scope, subject_id).await?,
            CohortSource::Campaign(subject_id),
        ),
        Level::Creative => (
            subject::creative(pool, &scope, window, subject_id).await?,
            CohortSource::Creative(subject_id),
        ),
    };
    let head = head.ok_or(ApiError::NotFound)?;
    let delivered = async {
        Ok::<_, ApiError>(match query.level {
            Level::Campaign => {
                ByPlatform::of_one_platform(delivery::campaign_by_day(pool, &scope, window, subject_id).await?)
            }
            Level::Creative => {
                ByPlatform::fold(delivery::creative_by_day_and_platform(pool, &scope, window, subject_id).await?)
            }
        })
    };
    let (delivered, age_cells, freshness) = tokio::try_join!(
        delivered,
        cohort::age_cells(pool, source, &scope.app_ids, window),
        freshness(pool, HOURLY, &head.ad_accounts, &head.app_ids, window),
    )?;

    let age_cells: BTreeMap<NaiveDate, AgeCells> =
        age_cells.into_iter().map(|((_, day), cells)| (day, cells)).collect();
    let installs: BTreeMap<NaiveDate, InstallDay> = age_cells
        .iter()
        .map(|(day, cells)| (*day, cohort::install_day(cells, *day, today)))
        .collect();
    let cohort_ages = cohort::revenue_by_age(&age_cells, today)
        .into_iter()
        .map(|found| {
            Ok(CohortAgeRevenue {
                age: found.age,
                install_days: found.install_days.try_into().map_err(ApiError::contract)?,
                earned: revenue_split(found.streams)?,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    let report = build(&delivered, &installs, head.video)?;
    Ok(Json(AnalyticsDailyReport {
        schema_version: schema_version()?,
        range: query.range,
        freshness,
        totals: report.0,
        cohort_ages: output::list(cohort_ages)?,
        days: output::list(report.1)?,
    }))
}

// The totals sum every day of the range, a day with Cohorts but no Delivery included; the rows are the days with
// Delivery, oldest first.
fn build(
    delivered: &ByPlatform,
    installs: &BTreeMap<NaiveDate, InstallDay>,
    video: bool,
) -> Result<(contracts::analytics_daily_report_v1::DailyFigures, Vec<DailyRow>), ApiError> {
    let days = &delivered.days;
    let mut totals = Tally::default();
    let every_day: BTreeSet<NaiveDate> = days.keys().chain(installs.keys()).copied().collect();
    for day in &every_day {
        totals.add(days.get(day), installs.get(day));
    }
    let rows = days
        .iter()
        .map(|(day, cell)| {
            let cohort = installs.get(day);
            let mut tally = Tally::default();
            tally.add(Some(cell), cohort);
            Ok(DailyRow {
                date: output::calendar_date(*day)?,
                figures: tally.daily_figures(
                    video && !delivered.is_mixed_on(day),
                    cohort.and_then(|found| found.dn).map(|(age, _)| age),
                )?,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    Ok((totals.daily_figures(video && !delivered.is_mixed(), None)?, rows))
}
