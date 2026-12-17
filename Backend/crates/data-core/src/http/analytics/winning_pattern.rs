use std::collections::HashMap;

use axum::Json;
use axum::extract::State;
use contracts::analytics_attribute_performance_v1::AttributeGroupValue;
use contracts::analytics_winning_pattern_v1::{
    AnalyticsWinningPattern, AnalyticsWinningPatternQuery, AnalyticsWinningPatternReason,
    AnalyticsWinningPatternStatus, HookSpread, HookTiming, RankingMetric, TopCreative, WinningAttribute, WinningValue,
};
use contracts::common_v1::{CreativeAttribute, HttpUrl};
use rust_decimal::Decimal;
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::AnalyticsState;
use super::attributes::load;
use super::attributes::pattern::{self, Candidate, Outcome, Pattern, Ranking, Spread};
use super::creative_list::names;
use super::error::ApiError;
use super::input::{Body, Scope, Window, parse_uuid};
use super::output;
use super::overview::schema_version;
use super::report::figures::derived;
use crate::metrics::Derived;

const TOP_CREATIVES_SHOWN: usize = 100;

// Winning Pattern of one App (ADR 0014). The App is one OS (a Store ID per OS), so no OS filter applies; Delivery of
// every Ad Platform is summed per Creative unless the query names one. Hook Rate is not comparable across Ad Platforms
// (Meta counts 3-second views, TikTok 2-second), so ranking by it needs one Ad Platform instead of mixing the two.
pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsWinningPatternQuery>,
) -> Result<Json<AnalyticsWinningPattern>, ApiError> {
    let window = Window::parse(&query.range)?;
    let app_id = parse_uuid(&query.app_id, "app_id")?;
    let allowed = Scope::new(&query.app_ids, None, None)?;
    if !allowed.app_ids.contains(&app_id) {
        return Err(ApiError::NotFound);
    }
    let scope = Scope {
        app_ids: vec![app_id],
        os: None,
        platform: query.platform_code.as_ref().map(|code| code.as_str().to_owned()),
    };
    let min_spend: Decimal = query
        .min_spend_usd
        .as_str()
        .parse()
        .map_err(|_| ApiError::invalid("min_spend_usd is not a decimal"))?;
    let ranking = ranking_of(query.ranking);
    if ranking == Ranking::HookRate && scope.platform.is_none() {
        return Ok(Json(insufficient(
            query.ranking,
            AnalyticsWinningPatternReason::HookRateNeedsOnePlatform,
            0,
        )?));
    }

    let pool = &state.pool;
    let units = load::units(pool, &scope, window, query.cohort_age).await?;
    let candidates = pattern::rank(&units, ranking, min_spend);
    let ids: Vec<Uuid> = candidates.iter().map(|candidate| candidate.creative_id).collect();
    let traits = load::traits(pool, &ids).await?;
    let found = pattern::pattern(&candidates, &traits, CreativeAttribute::VALUES);
    if found.outcome == Outcome::TooFewCandidates {
        return Ok(Json(insufficient(
            query.ranking,
            AnalyticsWinningPatternReason::TooFewCandidates,
            found.candidates,
        )?));
    }
    let top = &candidates[..found.top_n.min(TOP_CREATIVES_SHOWN)];
    let top_ids: Vec<Uuid> = top.iter().map(|candidate| candidate.creative_id).collect();
    let (names, thumbnails) = tokio::try_join!(names(pool, &top_ids), thumbnails(pool, &top_ids))?;
    let top_creatives = top
        .iter()
        .map(|candidate| top_creative(candidate, &names, &thumbnails))
        .collect::<Result<Vec<_>, _>>()?;
    ready(query.ranking, &found, top_creatives).map(Json)
}

fn ranking_of(metric: RankingMetric) -> Ranking {
    match metric {
        RankingMetric::Roas => Ranking::Roas,
        RankingMetric::Spend => Ranking::Spend,
        RankingMetric::Ipm => Ranking::Ipm,
        RankingMetric::Ctr => Ranking::Ctr,
        RankingMetric::HookRate => Ranking::HookRate,
    }
}

fn count(value: usize) -> Result<contracts::common_v1::Count, ApiError> {
    output::count_i64(i64::try_from(value).map_err(ApiError::contract)?)
}

fn share(value: Derived) -> Result<contracts::common_v1::Decimal, ApiError> {
    output::ratio_value(value.value().unwrap_or(Decimal::ZERO))
}

fn spread(spread: &Spread) -> Result<HookSpread, ApiError> {
    let seconds = |value: Option<Decimal>| value.map(output::ratio_value).transpose();
    Ok(HookSpread {
        creatives: count(spread.creatives)?,
        p25: seconds(spread.p25)?,
        median: seconds(spread.median)?,
        p75: seconds(spread.p75)?,
    })
}

fn insufficient(
    ranking: RankingMetric,
    reason: AnalyticsWinningPatternReason,
    candidates: usize,
) -> Result<AnalyticsWinningPattern, ApiError> {
    let none = spread(&Spread::default())?;
    Ok(AnalyticsWinningPattern {
        schema_version: schema_version()?,
        status: AnalyticsWinningPatternStatus::Insufficient,
        reason: Some(reason),
        ranking,
        candidates: count(candidates)?,
        top_n: count(0)?,
        attributes: output::list(Vec::new())?,
        hook_timing: HookTiming {
            top: none.clone(),
            all: none,
        },
        top_creatives: output::list(Vec::new())?,
    })
}

fn ready(
    ranking: RankingMetric,
    found: &Pattern,
    top_creatives: Vec<TopCreative>,
) -> Result<AnalyticsWinningPattern, ApiError> {
    let group_value = |value: &str| AttributeGroupValue::try_from(value.to_owned()).map_err(ApiError::contract);
    let attributes = found
        .attributes
        .iter()
        .map(|split| {
            let values = split
                .values
                .iter()
                .map(|value| {
                    Ok(WinningValue {
                        value: group_value(&value.value)?,
                        top_count: count(value.top_count)?,
                        all_count: count(value.all_count)?,
                        top_share: share(value.top_share)?,
                        all_share: share(value.all_share)?,
                        index: output::ratio(value.index)?,
                        spend_usd: output::money(value.top.spend())?,
                        roas: derived(value.top.roas())?,
                    })
                })
                .collect::<Result<Vec<_>, ApiError>>()?;
            Ok(WinningAttribute {
                attribute: output::closed_required(split.attribute, "Creative Attribute")?,
                typical: split.typical.as_deref().map(group_value).transpose()?,
                values: output::list(values)?,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    Ok(AnalyticsWinningPattern {
        schema_version: schema_version()?,
        status: AnalyticsWinningPatternStatus::Ready,
        reason: None,
        ranking,
        candidates: count(found.candidates)?,
        top_n: count(found.top_n)?,
        attributes: output::list(attributes)?,
        hook_timing: HookTiming {
            top: spread(&found.hook_timing.top)?,
            all: spread(&found.hook_timing.all)?,
        },
        top_creatives: output::list(top_creatives)?,
    })
}

fn top_creative(
    candidate: &Candidate,
    names: &HashMap<Uuid, String>,
    thumbnails: &HashMap<Uuid, String>,
) -> Result<TopCreative, ApiError> {
    let id = candidate.creative_id;
    let display_name = names.get(&id).map_or("", String::as_str);
    Ok(TopCreative {
        creative_id: output::uuid(id)?,
        display_name: output::name::<512>(display_name, &id.to_string())?,
        // A thumbnail the contract's URL pattern refuses is left out: a missing picture beats a broken answer.
        thumbnail_url: thumbnails.get(&id).and_then(|url| HttpUrl::try_from(url.clone()).ok()),
        metric: output::ratio_value(candidate.metric)?,
        spend_usd: output::money(candidate.tally.spend())?,
        roas: derived(candidate.tally.roas())?,
    })
}

// The newest thumbnail of each Creative over every Ad Platform.
async fn thumbnails(pool: &PgPool, ids: &[Uuid]) -> Result<HashMap<Uuid, String>, ApiError> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT DISTINCT ON (m.creative_id) m.creative_id, m.thumbnail_url FROM platform_media m \
         WHERE m.creative_id = ANY($1) AND m.thumbnail_url IS NOT NULL ORDER BY m.creative_id, m.created_at DESC",
    )
    .bind(ids)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().collect())
}
