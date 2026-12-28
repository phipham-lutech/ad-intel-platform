use std::collections::HashMap;

use axum::Json;
use axum::extract::State;
use contracts::analytics_campaign_list_v1::{
    AnalyticsCampaignList, AnalyticsCampaignListQuery, CampaignRow, CampaignSortField,
};
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::AnalyticsState;
use super::cohort::{self, CampaignCohort, CohortCell};
use super::delivery::{self, CampaignDelivery};
use super::error::ApiError;
use super::evaluation::{self, EvaluationRow, UnitKey};
use super::figures::Figures;
use super::input::{Body, Scope, Window};
use super::output;
use super::overview::schema_version;
use super::paging::{self, Keyed, Position, SortValue};
use crate::metrics::Reading;

pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsCampaignListQuery>,
) -> Result<Json<AnalyticsCampaignList>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, query.os, query.platform_code.as_ref())?;
    let field = query.sort.field;
    let order = query.sort.order;
    let position = query
        .cursor
        .as_ref()
        .map(|cursor| Position::decode(cursor.as_str(), field.as_str(), order))
        .transpose()?;
    if scope.is_empty() {
        return Ok(Json(page_of(Vec::new(), None, 0)?));
    }

    let pool = &state.pool;
    let age = query.cohort_age;
    // Cohorts and Evaluations are the slow reads. They are read for every Campaign only when they decide which rows are
    // on the page, and for the rows of the page otherwise. Ranking by installs, CPI or IPM needs no revenue, the slow
    // half of a Cohort, so that is left to the page as well.
    let ranks_by_revenue = matches!(field, CampaignSortField::Roas);
    let ranks_by_installs = matches!(
        field,
        CampaignSortField::AttributedInstalls | CampaignSortField::Cpi | CampaignSortField::Ipm
    );
    let ranks_by_evaluation =
        query.label.is_some() || matches!(field, CampaignSortField::Score | CampaignSortField::Opportunity);
    let deliveries = async {
        let rows = delivery::campaigns(pool, &scope, window).await?;
        let evaluations = if ranks_by_evaluation {
            evaluations_of(pool, rows.iter(), window).await?
        } else {
            HashMap::new()
        };
        Ok::<_, ApiError>((rows, evaluations))
    };
    let every_cohort = async {
        if ranks_by_revenue {
            Ok(by_campaign(cohort::campaigns(pool, &scope, window, age, None).await?))
        } else if ranks_by_installs {
            Ok(by_campaign(cohort::campaign_installs(pool, &scope, window).await?))
        } else {
            Ok(HashMap::new())
        }
    };
    let (mut cohorts, (rows, mut evaluations)) = tokio::try_join!(every_cohort, deliveries)?;

    let needle = query.search.as_ref().map(|text| text.to_lowercase());
    let wanted = query.label.map(|label| label.as_str());

    let mut items: Vec<Keyed<CampaignDelivery>> = Vec::with_capacity(rows.len());
    for row in rows {
        if needle
            .as_ref()
            .is_some_and(|needle| !row.name.to_lowercase().contains(needle.as_str()))
        {
            continue;
        }
        let evaluation = evaluations.get(&row.campaign_id);
        if wanted.is_some_and(|label| evaluation.map(|found| found.label.as_str()) != Some(label)) {
            continue;
        }
        let cohort_cell = cohorts.get(&row.campaign_id).copied().unwrap_or_default();
        let figures = figures_of(&row, &cohort_cell);
        let key = sort_key(field, &row, &figures, evaluation);
        items.push(Keyed {
            id: row.campaign_id,
            unit: String::new(),
            key,
            item: row,
        });
    }

    let total = items.len();
    paging::sort(&mut items, order);
    let limit = usize::try_from(query.limit.get()).map_err(ApiError::contract)?;
    let page = paging::page(&items, position.as_ref(), limit, field.as_str(), order);
    if !ranks_by_revenue {
        let ids: Vec<Uuid> = page.items.iter().map(|keyed| keyed.id).collect();
        cohorts = by_campaign(cohort::campaigns(pool, &scope, window, age, Some(&ids)).await?);
    }
    if !ranks_by_evaluation {
        evaluations = evaluations_of(pool, page.items.iter().map(|keyed| &keyed.item), window).await?;
    }
    let rows = page
        .items
        .iter()
        .map(|keyed| {
            let cohort_cell = cohorts.get(&keyed.id).copied().unwrap_or_default();
            let figures = figures_of(&keyed.item, &cohort_cell);
            campaign_row(&keyed.item, &figures, evaluations.get(&keyed.id))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(page_of(rows, page.next, total)?))
}

fn by_campaign(rows: Vec<CampaignCohort>) -> HashMap<Uuid, CohortCell> {
    rows.into_iter().map(|row| (row.campaign_id, row.cell.into())).collect()
}

async fn evaluations_of(
    pool: &PgPool,
    rows: impl Iterator<Item = &CampaignDelivery>,
    window: Window,
) -> Result<HashMap<Uuid, EvaluationRow>, ApiError> {
    let units: Vec<UnitKey> = rows
        .map(|row| UnitKey {
            subject_id: row.campaign_id,
            app_id: row.app_id,
            os: row.os.clone(),
            platform_code: row.platform_code.clone(),
        })
        .collect();
    let found = evaluation::latest_for_list(pool, "campaign", &units, window.to).await?;
    Ok(found.into_iter().map(|row| (row.subject_id, row)).collect())
}

fn figures_of(row: &CampaignDelivery, cohort: &CohortCell) -> Figures {
    Figures {
        delivery: row.totals(),
        cohort: cohort.totals(),
    }
}

fn sort_key(
    field: CampaignSortField,
    row: &CampaignDelivery,
    figures: &Figures,
    evaluation: Option<&EvaluationRow>,
) -> Option<SortValue> {
    let number = |value: Option<rust_decimal::Decimal>| value.map(SortValue::Number);
    match field {
        CampaignSortField::SpendUsd => number(Some(figures.spend())),
        CampaignSortField::AttributedInstalls => number(match figures.installs() {
            Reading::Known(installs) => Some(installs),
            Reading::Pending => None,
        }),
        CampaignSortField::Cpi => number(figures.cpi().value()),
        CampaignSortField::Roas => number(figures.roas().value()),
        CampaignSortField::Ipm => number(figures.ipm().value()),
        CampaignSortField::Score => number(evaluation.and_then(|found| found.score)),
        CampaignSortField::Opportunity => number(evaluation.and_then(|found| found.opportunity)),
        CampaignSortField::Name => Some(SortValue::name(&row.name)),
    }
}

fn campaign_row(
    row: &CampaignDelivery,
    figures: &Figures,
    evaluation: Option<&EvaluationRow>,
) -> Result<CampaignRow, ApiError> {
    Ok(CampaignRow {
        campaign_id: output::uuid(row.campaign_id)?,
        name: output::name::<512>(&row.name, &row.campaign_id.to_string())?,
        platform_code: output::platform_code(&row.platform_code)?,
        app_id: output::uuid(row.app_id)?,
        os: output::closed_required(&row.os, "OS")?,
        spend_usd: output::money(figures.spend())?,
        attributed_installs: output::count(figures.installs())?,
        cpi: output::ratio(figures.cpi())?,
        roas: output::ratio(figures.roas())?,
        ipm: output::ratio(figures.ipm())?,
        score: evaluation.and_then(EvaluationRow::score),
        opportunity: evaluation.and_then(EvaluationRow::opportunity),
        label: evaluation.and_then(EvaluationRow::label),
        gates: evaluation.map_or_else(evaluation::no_gates, EvaluationRow::gates),
        data_trust: evaluation.and_then(EvaluationRow::data_trust),
        mmp_pending: figures.mmp_pending(),
    })
}

fn page_of(rows: Vec<CampaignRow>, next: Option<Position>, total: usize) -> Result<AnalyticsCampaignList, ApiError> {
    Ok(AnalyticsCampaignList {
        schema_version: schema_version()?,
        rows: output::list(rows)?,
        next_cursor: next
            .map(|position| contracts::Text::try_from(position.encode()).map_err(ApiError::contract))
            .transpose()?,
        total: output::count_i64(i64::try_from(total).map_err(ApiError::contract)?)?,
    })
}
