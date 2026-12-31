use std::collections::{BTreeMap, HashMap};

use axum::Json;
use axum::extract::State;
use contracts::analytics_attribute_performance_v1::AttributeGroupValue;
use contracts::analytics_creative_cost_v1::{
    AnalyticsCreativeCost, AnalyticsCreativeCostQuery, CostCoverage, CostCreative, CostGroup, CostPlatform, CostTotal,
    CostVerdict,
};
use contracts::common_v1::{Count, CreativeAttribute, HttpUrl};
use rust_decimal::Decimal;
use sqlx::types::Uuid;

use super::AnalyticsState;
use super::attributes::cost::{self, Cost, Group, Verdict};
use super::attributes::load;
use super::creative_list::names;
use super::delivery::{self, CreativeDelivery, DeliveryCell};
use super::error::ApiError;
use super::input::{Body, Scope, Window, parse_uuid};
use super::output;
use super::overview::schema_version;
use super::report::figures;
use super::thumbnails;
use crate::metrics;

const CREATIVES_SHOWN: usize = 12;

struct Pictures {
    names: HashMap<Uuid, String>,
    thumbnails: HashMap<Uuid, String>,
}

// Creative Cost of one App (ADR 0020): the kinds of Creative that get cheaper installs than the App as a whole. Each Ad
// Platform counts installs its own way, so one of them is compared at a time and their numbers are never summed.
pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsCreativeCostQuery>,
) -> Result<Json<AnalyticsCreativeCost>, ApiError> {
    let window = Window::parse(&query.range)?;
    let app_id = parse_uuid(&query.app_id, "app_id")?;
    let allowed = Scope::new(&query.app_ids, None, None)?;
    if !allowed.app_ids.contains(&app_id) {
        return Err(ApiError::NotFound);
    }
    let min_spend: Decimal = query
        .min_spend_usd
        .as_str()
        .parse()
        .map_err(|_| ApiError::invalid("min_spend_usd is not a decimal"))?;
    let scope = Scope {
        app_ids: vec![app_id],
        os: None,
        platform: None,
    };

    let pool = &state.pool;
    let rows = delivery::creatives(pool, &scope, window, &[]).await?;
    let platforms = spend_by_platform(&rows);
    let platform = query
        .platform_code
        .as_ref()
        .map(|code| code.as_str().to_owned())
        .or_else(|| platforms.first().map(|(code, _)| code.clone()));
    let costs = costs_on(&rows, platform.as_deref());
    let total = cost::sum(&costs);
    let creatives = costs.len();
    let compared: Vec<Cost> = costs
        .into_iter()
        .filter(|cost| cost.cell.spend_usd >= min_spend)
        .collect();

    let ids: Vec<Uuid> = compared.iter().map(|cost| cost.creative_id).collect();
    let traits = load::traits(pool, &ids).await?;
    let groups = cost::cpi(&total)
        .value()
        .map(|app_cpi| cost::groups(&compared, &traits, CreativeAttribute::VALUES, app_cpi))
        .unwrap_or_default();
    let cheapest = cost::cheapest(&compared, CREATIVES_SHOWN);

    let mut shown: Vec<Uuid> = groups
        .iter()
        .flat_map(|group| &group.samples)
        .chain(&cheapest)
        .map(|cost| cost.creative_id)
        .collect();
    shown.sort_unstable();
    shown.dedup();
    let (names, thumbnails) = tokio::try_join!(names(pool, &shown), thumbnails::live(pool, &shown, (state.clock)()))?;
    let pictures = Pictures { names, thumbnails };

    let coverage = CreativeAttribute::VALUES
        .iter()
        .map(|attribute| {
            Ok(CostCoverage {
                attribute: output::closed_required(attribute, "Creative Attribute")?,
                labelled: count(cost::labelled(&compared, &traits, attribute))?,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    Ok(Json(AnalyticsCreativeCost {
        schema_version: schema_version()?,
        platform_code: platform.as_deref().map(output::platform_code).transpose()?,
        platforms: output::list(
            platforms
                .iter()
                .map(|(code, spend)| {
                    Ok(CostPlatform {
                        platform_code: output::platform_code(code)?,
                        spend_usd: output::money(*spend)?,
                    })
                })
                .collect::<Result<Vec<_>, ApiError>>()?,
        )?,
        min_creatives: count(cost::MIN_CREATIVES)?,
        total: CostTotal {
            spend_usd: output::money(total.spend_usd)?,
            installs: figures::count(metrics::platform_installs(&total.totals()))?,
            cpi: figures::derived(cost::cpi(&total))?,
            creatives: count(creatives)?,
            compared: count(compared.len())?,
        },
        coverage: output::list(coverage)?,
        groups: output::list(
            groups
                .iter()
                .map(|group| cost_group(group, &pictures))
                .collect::<Result<Vec<_>, _>>()?,
        )?,
        creatives: output::list(cost_creatives(&cheapest, &pictures)?)?,
    }))
}

// Most Spend first; an Ad Platform that spent nothing is left out.
fn spend_by_platform(rows: &[CreativeDelivery]) -> Vec<(String, Decimal)> {
    let mut spend: BTreeMap<&str, Decimal> = BTreeMap::new();
    for row in rows {
        *spend.entry(&row.platform_code).or_default() += row.cell.spend_usd;
    }
    let mut platforms: Vec<(String, Decimal)> = spend
        .into_iter()
        .filter(|(_, spend)| !spend.is_zero())
        .map(|(code, spend)| (code.to_owned(), spend))
        .collect();
    platforms.sort_by_key(|(_, spend)| std::cmp::Reverse(*spend));
    platforms
}

fn costs_on(rows: &[CreativeDelivery], platform: Option<&str>) -> Vec<Cost> {
    let mut cells: BTreeMap<Uuid, DeliveryCell> = BTreeMap::new();
    for row in rows.iter().filter(|row| Some(row.platform_code.as_str()) == platform) {
        cells
            .entry(row.creative_id)
            .or_insert(DeliveryCell::EMPTY)
            .merge(&row.cell);
    }
    cells
        .into_iter()
        .map(|(creative_id, cell)| Cost { creative_id, cell })
        .collect()
}

fn count(value: usize) -> Result<Count, ApiError> {
    output::count_i64(i64::try_from(value).map_err(ApiError::contract)?)
}

fn cost_group(group: &Group, pictures: &Pictures) -> Result<CostGroup, ApiError> {
    Ok(CostGroup {
        attribute: output::closed_required(group.attribute, "Creative Attribute")?,
        value: AttributeGroupValue::try_from(group.value.clone()).map_err(ApiError::contract)?,
        creatives: count(group.creatives)?,
        cheaper: count(group.cheaper)?,
        spend_usd: output::money(group.cell.spend_usd)?,
        installs: figures::count(metrics::platform_installs(&group.cell.totals()))?,
        cpi: figures::derived(cost::cpi(&group.cell))?,
        ratio: group.ratio.map(output::ratio_value).transpose()?,
        verdict: match group.verdict {
            Verdict::Cheaper => CostVerdict::Cheaper,
            Verdict::Similar => CostVerdict::Similar,
            Verdict::Pricier => CostVerdict::Pricier,
            Verdict::TooFew => CostVerdict::TooFew,
        },
        samples: output::list(cost_creatives(&group.samples, pictures)?)?,
    })
}

fn cost_creatives(costs: &[Cost], pictures: &Pictures) -> Result<Vec<CostCreative>, ApiError> {
    costs
        .iter()
        .map(|cost| {
            let id = cost.creative_id;
            let display_name = pictures.names.get(&id).map_or("", String::as_str);
            Ok(CostCreative {
                creative_id: output::uuid(id)?,
                display_name: output::name::<512>(display_name, &id.to_string())?,
                // A thumbnail the contract's URL pattern refuses is left out: a missing picture beats a broken answer.
                thumbnail_url: pictures
                    .thumbnails
                    .get(&id)
                    .and_then(|url| HttpUrl::try_from(url.clone()).ok()),
                spend_usd: output::money(cost.cell.spend_usd)?,
                installs: figures::count(metrics::platform_installs(&cost.cell.totals()))?,
                cpi: figures::derived(cost::cpi(&cost.cell))?,
            })
        })
        .collect()
}
