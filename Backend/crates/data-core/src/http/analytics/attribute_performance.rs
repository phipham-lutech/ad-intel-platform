use axum::Json;
use axum::extract::State;
use contracts::analytics_attribute_performance_v1::{
    AnalyticsAttributePerformance, AnalyticsAttributePerformanceQuery, AttributeFigures, AttributeGroupValue,
    AttributePerformanceRow,
};
use contracts::common_v1::CreativeAttribute;
use rust_decimal::Decimal;

use super::AnalyticsState;
use super::attributes::performance::perform;
use super::attributes::{Tally, Traits, load};
use super::error::ApiError;
use super::input::{Body, Scope, Window};
use super::output;
use super::overview::schema_version;
use super::report::figures::{count, derived};

// Attribute Performance (spec Creative Attribute Intelligence 3B): the Creative list's units grouped by the trusted
// value of each Creative Attribute. The work is in attributes::performance; this reads and writes the contract.
pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsAttributePerformanceQuery>,
) -> Result<Json<AnalyticsAttributePerformance>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, query.os, query.platform_code.as_ref())?;
    let attributes: Vec<&'static str> = match query.attribute {
        Some(attribute) => vec![attribute.as_str()],
        None => CreativeAttribute::VALUES.to_vec(),
    };
    let (units, traits) = if scope.is_empty() {
        (Vec::new(), Traits::default())
    } else {
        let units = load::units(&state.pool, &scope, window, query.cohort_age).await?;
        let traits = load::traits(&state.pool, &load::creative_ids(&units)).await?;
        (units, traits)
    };
    let performance = perform(&units, &traits, &attributes);
    // Hook views are counted differently per Ad Platform (Meta 3s, TikTok 2s): a rate over several means nothing.
    let hook_allowed = scope.platform.is_some();
    let total = &performance.total;
    let rows = performance
        .rows
        .iter()
        .map(|row| {
            let figures = figures(&row.tally, total, hook_allowed)?;
            Ok(AttributePerformanceRow {
                attribute: output::closed_required(row.attribute, "Creative Attribute")?,
                value: AttributeGroupValue::try_from(row.value.clone()).map_err(ApiError::contract)?,
                creatives: figures.creatives,
                spend_usd: figures.spend_usd,
                spend_share: figures.spend_share,
                impressions: figures.impressions,
                ctr: figures.ctr,
                cpm: figures.cpm,
                attributed_installs: figures.attributed_installs,
                cpi: figures.cpi,
                ipm: figures.ipm,
                roas: figures.roas,
                roas_coverage: figures.roas_coverage,
                hook_rate: figures.hook_rate,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    Ok(Json(AnalyticsAttributePerformance {
        schema_version: schema_version()?,
        total: figures(total, total, hook_allowed)?,
        rows: output::list(rows)?,
    }))
}

fn figures(tally: &Tally, total: &Tally, hook_allowed: bool) -> Result<AttributeFigures, ApiError> {
    Ok(AttributeFigures {
        creatives: output::count_i64(i64::try_from(tally.creatives()).map_err(ApiError::contract)?)?,
        spend_usd: output::money(tally.spend())?,
        spend_share: output::ratio(tally.share_of(total))?,
        impressions: output::count_value(tally.impressions().max(Decimal::ZERO))?,
        ctr: derived(tally.ctr())?,
        cpm: derived(tally.cpm())?,
        attributed_installs: count(tally.installs())?,
        cpi: derived(tally.cpi())?,
        ipm: derived(tally.ipm())?,
        roas: derived(tally.roas())?,
        roas_coverage: derived(tally.roas_coverage())?,
        hook_rate: hook_allowed.then(|| derived(tally.hook_rate())).transpose()?,
    })
}
