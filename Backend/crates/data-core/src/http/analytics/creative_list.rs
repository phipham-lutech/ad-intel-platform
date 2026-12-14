use std::collections::HashMap;

use axum::Json;
use axum::extract::State;
use contracts::analytics_creative_list_v1::{
    AnalyticsCreativeList, AnalyticsCreativeListQuery, CreativeRow, CreativeSortField,
};
use rust_decimal::Decimal;
use sqlx::types::Uuid;
use sqlx::{FromRow, PgPool};

use super::AnalyticsState;
use super::cohort::{self, CohortCell};
use super::delivery::{self, CreativeDelivery};
use super::error::ApiError;
use super::evaluation::{self, EvaluationRow, UnitKey};
use super::figures::Figures;
use super::input::{Body, Scope, Window};
use super::output;
use super::overview::schema_version;
use super::paging::{self, Keyed, Position, SortValue};
use crate::metrics::{self, Reading};

pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsCreativeListQuery>,
) -> Result<Json<AnalyticsCreativeList>, ApiError> {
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
    let attributes: Vec<(String, String)> = query
        .attributes
        .iter()
        .map(|filter| (filter.attribute.as_str().to_owned(), filter.value.as_str().to_owned()))
        .collect();
    let deliveries = async {
        let rows = delivery::creatives(pool, &scope, window, &attributes).await?;
        let units: Vec<UnitKey> = rows
            .iter()
            .map(|row| UnitKey {
                subject_id: row.creative_id,
                app_id: row.app_id,
                os: row.os.clone(),
                platform_code: row.platform_code.clone(),
            })
            .collect();
        let ids: Vec<Uuid> = rows.iter().map(|row| row.creative_id).collect();
        let (evaluations, names, thumbnails) = tokio::try_join!(
            evaluation::latest_for_list(pool, "creative", &units, window.to),
            names(pool, &ids),
            thumbnails(pool, &ids),
        )?;
        Ok::<_, ApiError>((rows, evaluations, names, thumbnails))
    };
    let (cohorts, (rows, evaluations, names, thumbnails)) =
        tokio::try_join!(cohort::creatives(pool, &scope, window, age), deliveries)?;

    let mut cohort_cells: HashMap<UnitKey, CohortCell> = HashMap::new();
    for row in cohorts {
        let key = UnitKey {
            subject_id: row.creative_id,
            app_id: row.app_id,
            os: row.os,
            platform_code: row.platform_code,
        };
        cohort_cells.entry(key).or_default().merge(&row.cell);
    }
    let mut evaluations = evaluation::by_unit(evaluations);
    let needle = query.search.as_ref().map(|text| text.to_lowercase());
    let wanted = query.label.map(|label| label.as_str());
    // Hook views are defined per Ad Platform (Meta 3s, TikTok 2s), so a Hook Rate is only answered, and only sortable,
    // when the query is narrowed to one Ad Platform.
    let hook_allowed = scope.platform.is_some();

    let mut items: Vec<Keyed<Item>> = Vec::with_capacity(rows.len());
    for row in rows {
        let display_name = names.get(&row.creative_id).cloned().unwrap_or_default();
        if needle
            .as_ref()
            .is_some_and(|needle| !display_name.to_lowercase().contains(needle.as_str()))
        {
            continue;
        }
        let key = UnitKey {
            subject_id: row.creative_id,
            app_id: row.app_id,
            os: row.os.clone(),
            platform_code: row.platform_code.clone(),
        };
        let evaluation = evaluations.remove(&key);
        if wanted.is_some_and(|label| evaluation.as_ref().map(|found| found.label.as_str()) != Some(label)) {
            continue;
        }
        let cohort_cell = cohort_cells.remove(&key).unwrap_or_default();
        let figures = Figures::new(&row.cell, &cohort_cell);
        let hook_rate = if hook_allowed {
            metrics::hook_rate(&figures.delivery).value()
        } else {
            None
        };
        let platform_only = evaluation
            .as_ref()
            .map_or(!cohort_cell.has_rows(), |found| found.platform_only);
        let thumbnail = thumbnails.get(&(row.creative_id, row.platform_code.clone())).cloned();
        let sort = sort_key(field, &display_name, &figures, hook_rate, evaluation.as_ref());
        // One Creative has a row per Evaluation unit, so ties are broken on the whole unit, not on the Creative alone.
        items.push(Keyed {
            id: row.creative_id,
            unit: format!("{}:{}:{}", row.platform_code, row.os, row.app_id.simple()),
            key: sort,
            item: Item {
                row,
                display_name,
                thumbnail,
                figures,
                hook_rate,
                platform_only,
                evaluation,
            },
        });
    }

    let total = items.len();
    paging::sort(&mut items, order);
    let limit = usize::try_from(query.limit.get()).map_err(ApiError::contract)?;
    let page = paging::page(&items, position.as_ref(), limit, field.as_str(), order);
    let rows = page
        .items
        .iter()
        .map(|keyed| creative_row(&keyed.item))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Json(page_of(rows, page.next, total)?))
}

struct Item {
    row: CreativeDelivery,
    display_name: String,
    thumbnail: Option<String>,
    figures: Figures,
    hook_rate: Option<Decimal>,
    platform_only: bool,
    evaluation: Option<EvaluationRow>,
}

fn sort_key(
    field: CreativeSortField,
    display_name: &str,
    figures: &Figures,
    hook_rate: Option<Decimal>,
    evaluation: Option<&EvaluationRow>,
) -> Option<SortValue> {
    let number = |value: Option<Decimal>| value.map(SortValue::Number);
    match field {
        CreativeSortField::SpendUsd => number(Some(figures.spend())),
        CreativeSortField::AttributedInstalls => number(match figures.installs() {
            Reading::Known(installs) => Some(installs),
            Reading::Pending => None,
        }),
        CreativeSortField::Cpi => number(figures.cpi().value()),
        CreativeSortField::Roas => number(figures.roas().value()),
        CreativeSortField::Ipm => number(figures.ipm().value()),
        CreativeSortField::Score => number(evaluation.and_then(|found| found.score)),
        CreativeSortField::HookRate => number(hook_rate),
        CreativeSortField::DisplayName => Some(SortValue::name(display_name)),
    }
}

fn creative_row(item: &Item) -> Result<CreativeRow, ApiError> {
    let row = &item.row;
    let figures = &item.figures;
    let evaluation = item.evaluation.as_ref();
    // A thumbnail the contract's URL pattern refuses is left out: a missing picture beats a broken answer.
    let thumbnail_url = item
        .thumbnail
        .as_ref()
        .and_then(|url| contracts::common_v1::HttpUrl::try_from(url.clone()).ok());
    Ok(CreativeRow {
        creative_id: output::uuid(row.creative_id)?,
        display_name: output::name::<512>(&item.display_name, &row.creative_id.to_string())?,
        thumbnail_url,
        app_id: output::uuid(row.app_id)?,
        os: output::closed_required(&row.os, "OS")?,
        platform_code: output::platform_code(&row.platform_code)?,
        spend_usd: output::money(figures.spend())?,
        attributed_installs: output::count(figures.installs())?,
        cpi: output::ratio(figures.cpi())?,
        roas: output::ratio(figures.roas())?,
        ipm: output::ratio(figures.ipm())?,
        hook_rate: item.hook_rate.map(output::ratio_value).transpose()?,
        score: evaluation.and_then(EvaluationRow::score),
        label: evaluation.and_then(EvaluationRow::label),
        platform_only: item.platform_only,
        gates: evaluation.map_or_else(evaluation::no_gates, EvaluationRow::gates),
        // Adjust has no Creative data for a platform-only row and never will: nothing there is Pending.
        mmp_pending: !item.platform_only && figures.mmp_pending(),
    })
}

fn page_of(rows: Vec<CreativeRow>, next: Option<Position>, total: usize) -> Result<AnalyticsCreativeList, ApiError> {
    Ok(AnalyticsCreativeList {
        schema_version: schema_version()?,
        rows: output::list(rows)?,
        next_cursor: next
            .map(|position| contracts::Text::try_from(position.encode()).map_err(ApiError::contract))
            .transpose()?,
        total: output::count_i64(i64::try_from(total).map_err(ApiError::contract)?)?,
    })
}

async fn names(pool: &PgPool, ids: &[Uuid]) -> Result<HashMap<Uuid, String>, ApiError> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as("SELECT c.id, c.display_name FROM creatives c WHERE c.id = ANY($1)")
        .bind(ids)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().collect())
}

#[derive(Debug, FromRow)]
struct Thumbnail {
    creative_id: Uuid,
    platform_code: String,
    thumbnail_url: String,
}

// The newest thumbnail of the Creative on each Ad Platform: Platform Media of one Creative can differ per platform.
async fn thumbnails(pool: &PgPool, ids: &[Uuid]) -> Result<HashMap<(Uuid, String), String>, ApiError> {
    let rows: Vec<Thumbnail> = sqlx::query_as(
        "SELECT DISTINCT ON (m.creative_id, m.platform_code) m.creative_id, m.platform_code, m.thumbnail_url \
         FROM platform_media m WHERE m.creative_id = ANY($1) AND m.thumbnail_url IS NOT NULL \
         ORDER BY m.creative_id, m.platform_code, m.created_at DESC",
    )
    .bind(ids)
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| ((row.creative_id, row.platform_code), row.thumbnail_url))
        .collect())
}
