use std::collections::{BTreeMap, HashMap};

use axum::Json;
use axum::extract::State;
use chrono::NaiveDate;
use contracts::analytics_campaign_detail_v1::{
    AnalyticsCampaignDetail, AnalyticsCampaignDetailQuery, CampaignInfo, ChildCreative, ComponentScores,
    EvaluationDetail, GateDetail, Totals, TrendPoint,
};
use contracts::common_v1::GateCode;
use rust_decimal::Decimal;
use serde_json::Value;
use sqlx::types::Uuid;
use sqlx::{FromRow, PgPool};

use super::AnalyticsState;
use super::cohort::{self, CohortCell, Subject};
use super::cohort_curve;
use super::delivery::{self, DeliveryCell};
use super::error::ApiError;
use super::evaluation::{self, EvaluationRow, UnitKey};
use super::figures::Figures;
use super::input::{Body, Lookback, Scope, Window, parse_uuid};
use super::output;
use super::overview::schema_version;
use crate::eval::label::{Gate, GateThresholds};
use crate::eval::score::Os;
use crate::metrics::{self, Derived, Reading, acceleration, velocity};
use crate::writer::config::reporting_today;

const MAX_CREATIVES: usize = 200;

pub async fn handle(
    State(state): State<AnalyticsState>,
    Body(query): Body<AnalyticsCampaignDetailQuery>,
) -> Result<Json<AnalyticsCampaignDetail>, ApiError> {
    let window = Window::parse(&query.range)?;
    let scope = Scope::new(&query.app_ids, None, None)?;
    let campaign_id = parse_uuid(&query.campaign_id, "campaign_id")?;
    if scope.is_empty() {
        return Err(ApiError::NotFound);
    }
    let pool = &state.pool;
    let campaign = find(pool, &scope, campaign_id).await?.ok_or(ApiError::NotFound)?;
    let today = reporting_today((state.clock)());
    let age = query.cohort_age;
    let unit = UnitKey {
        subject_id: campaign_id,
        app_id: campaign.app_id,
        os: campaign.os.clone(),
        platform_code: campaign.platform_code.clone(),
    };

    let evaluation_part = async {
        let latest = evaluation::latest(pool, "campaign", std::slice::from_ref(&unit), window.to).await?;
        match latest.into_iter().next() {
            Some(row) => Ok::<_, ApiError>(Some(
                evaluation_detail(pool, &campaign, row, state.lookback_days).await?,
            )),
            None => Ok(None),
        }
    };
    let (delivered, cohorts, curve, evaluation, creatives) = tokio::try_join!(
        delivery::campaign_by_day(pool, &scope, window, campaign_id),
        cohort::campaign_by_day(pool, &scope, window, age, campaign_id),
        cohort_curve::points(pool, &scope, window, Subject::Campaign(campaign_id), today),
        evaluation_part,
        children(pool, &campaign, window),
    )?;

    let days: BTreeMap<NaiveDate, DeliveryCell> = delivered
        .into_iter()
        .map(|row| (row.reporting_date, row.cell))
        .collect();
    let installs: BTreeMap<NaiveDate, CohortCell> =
        cohorts.into_iter().map(|row| (row.install_date, row.cell)).collect();
    let mut total_delivery = DeliveryCell::EMPTY;
    days.values().for_each(|cell| total_delivery.merge(cell));
    let mut total_cohort = CohortCell::default();
    installs.values().for_each(|cell| total_cohort.merge(cell));

    Ok(Json(AnalyticsCampaignDetail {
        schema_version: schema_version()?,
        campaign: CampaignInfo {
            campaign_id: output::uuid(campaign_id)?,
            name: output::name::<512>(&campaign.name, &campaign_id.to_string())?,
            platform_code: output::platform_code(&campaign.platform_code)?,
            app_id: output::uuid(campaign.app_id)?,
            os: output::closed_required(&campaign.os, "OS")?,
            status: output::name::<64>(&campaign.status, "unknown")?,
        },
        evaluation,
        totals: totals(&Figures::new(&total_delivery, &total_cohort), !days.is_empty())?,
        cohort_curve: output::list(curve)?,
        trend: output::list(trend(window, &days, &installs)?)?,
        creatives: output::list(creatives)?,
    }))
}

#[derive(Debug, FromRow)]
struct CampaignHead {
    id: Uuid,
    name: String,
    platform_code: String,
    app_id: Uuid,
    os: String,
    status: String,
    monetization: Option<String>,
}

// The Campaign, only when its current App is inside the App Scope: a Campaign of another App does not exist here.
async fn find(pool: &PgPool, scope: &Scope, campaign_id: Uuid) -> Result<Option<CampaignHead>, ApiError> {
    Ok(sqlx::query_as(
        "SELECT c.id, c.name, c.platform_code, c.app_id, a.os, c.status, a.monetization \
         FROM campaigns c JOIN apps a ON a.id = c.app_id WHERE c.id = $1 AND c.app_id = ANY($2)",
    )
    .bind(campaign_id)
    .bind(&scope.app_ids[..])
    .fetch_optional(pool)
    .await?)
}

fn totals(figures: &Figures, has_delivery: bool) -> Result<Totals, ApiError> {
    let delivery = &figures.delivery;
    Ok(Totals {
        spend_usd: output::money(figures.spend())?,
        impressions: output::count(delivery.impressions)?.ok_or_else(|| ApiError::contract("impressions pending"))?,
        link_clicks: output::count(delivery.link_clicks)?.ok_or_else(|| ApiError::contract("link clicks pending"))?,
        attributed_installs: if has_delivery {
            output::count(figures.installs())?
        } else {
            None
        },
        cpm: output::ratio(metrics::cpm(delivery))?,
        link_ctr: output::ratio(metrics::link_ctr(delivery))?,
        cpc: output::ratio(metrics::cpc(delivery))?,
        ipm: output::ratio(figures.ipm())?,
        cpi: output::ratio(figures.cpi())?,
        roas: output::ratio(figures.roas())?,
        mmp_pending: has_delivery && figures.mmp_pending(),
    })
}

// One point per day with Delivery. ROAS and IPM are worked out for every day of the range first, a day without
// Delivery being "no data", so Velocity and Acceleration never bridge a gap.
fn trend(
    window: Window,
    days: &BTreeMap<NaiveDate, DeliveryCell>,
    installs: &BTreeMap<NaiveDate, CohortCell>,
) -> Result<Vec<TrendPoint>, ApiError> {
    let figures: Vec<(NaiveDate, Option<Figures>)> = window
        .days()
        .map(|day| {
            let figures = days.get(&day).map(|cell| {
                let cohort = installs.get(&day).copied().unwrap_or_default();
                Figures::new(cell, &cohort)
            });
            (day, figures)
        })
        .collect();
    let series = |pick: fn(&Figures) -> Derived| -> Vec<Derived> {
        figures
            .iter()
            .map(|(_, figures)| figures.as_ref().map_or(Derived::None, pick))
            .collect()
    };
    let roas = series(Figures::roas);
    let ipm = series(Figures::ipm);
    let (roas_velocity, roas_acceleration) = (velocity(&roas), acceleration(&roas));
    let (ipm_velocity, ipm_acceleration) = (velocity(&ipm), acceleration(&ipm));
    let at = |series: &[Derived], index: usize| series.get(index).copied().unwrap_or(Derived::None);
    let mut points = Vec::new();
    for (index, (day, figures)) in figures.iter().enumerate() {
        let Some(figures) = figures else {
            continue;
        };
        points.push(TrendPoint {
            date: output::calendar_date(*day)?,
            spend_usd: output::money(figures.spend())?,
            roas: output::ratio(at(&roas, index))?,
            roas_velocity: output::ratio(at(&roas_velocity, index))?,
            roas_acceleration: output::ratio(at(&roas_acceleration, index))?,
            ipm: output::ratio(at(&ipm, index))?,
            ipm_velocity: output::ratio(at(&ipm_velocity, index))?,
            ipm_acceleration: output::ratio(at(&ipm_acceleration, index))?,
        });
    }
    Ok(points)
}

// The Creatives that ran in the Campaign and what each spent there. Spend is per Campaign, so it is read from the
// hourly facts: the Creative rollup sums a Creative over every Campaign it ran in.
async fn children(pool: &PgPool, campaign: &CampaignHead, window: Window) -> Result<Vec<ChildCreative>, ApiError> {
    let spend: Vec<(Uuid, String, Decimal)> = sqlx::query_as(
        "SELECT m.creative_id, c.display_name, sum(f.spend_usd) AS spend_usd \
         FROM fact_delivery_hourly f \
         JOIN ads d ON d.id = f.ad_id \
         JOIN platform_media m ON m.id = d.platform_media_id \
         JOIN creatives c ON c.id = m.creative_id \
         WHERE f.app_id = $1 AND f.campaign_id = $2 AND f.reporting_date BETWEEN $3 AND $4 \
         GROUP BY m.creative_id, c.display_name ORDER BY sum(f.spend_usd) DESC, m.creative_id LIMIT $5",
    )
    .bind(campaign.app_id)
    .bind(campaign.id)
    .bind(window.from)
    .bind(window.to)
    .bind(i64::try_from(MAX_CREATIVES).map_err(ApiError::contract)?)
    .fetch_all(pool)
    .await?;
    let units: Vec<UnitKey> = spend
        .iter()
        .map(|(creative_id, _, _)| UnitKey {
            subject_id: *creative_id,
            app_id: campaign.app_id,
            os: campaign.os.clone(),
            platform_code: campaign.platform_code.clone(),
        })
        .collect();
    let evaluations: HashMap<Uuid, EvaluationRow> = evaluation::latest(pool, "creative", &units, window.to)
        .await?
        .into_iter()
        .map(|row| (row.subject_id, row))
        .collect();
    spend
        .into_iter()
        .map(|(creative_id, display_name, spent)| {
            let evaluation = evaluations.get(&creative_id);
            Ok(ChildCreative {
                creative_id: output::uuid(creative_id)?,
                display_name: output::name::<512>(&display_name, &creative_id.to_string())?,
                spend_usd: output::money(spent)?,
                score: evaluation.and_then(EvaluationRow::score),
                label: evaluation.and_then(EvaluationRow::label),
            })
        })
        .collect()
}

// What each Gate saw, measured as the Evaluation job measures it: over its lookback (COHORT_MAX_WINDOW_DAYS) ending on
// the eval date, for the App and OS of the Evaluation, with only days with Spend as active days. The passed flag is the
// stored Evaluation's. The job keeps no Good Time Ratio per Gate, so G5 has no observed value.
async fn evaluation_detail(
    pool: &PgPool,
    campaign: &CampaignHead,
    row: EvaluationRow,
    lookback_days: u32,
) -> Result<EvaluationDetail, ApiError> {
    let os = if row.os == "ios" { Os::Ios } else { Os::Android };
    let defaults = GateThresholds::spec_default(os, campaign.monetization.as_deref() == Some("sub"));
    let stored: Option<Value> = sqlx::query_scalar("SELECT thresholds FROM formula_versions WHERE id = $1")
        .bind(row.formula_version_id)
        .fetch_optional(pool)
        .await?;
    let thresholds = stored
        .and_then(|value| GateThresholds::from_json(&value, os, &defaults).ok())
        .unwrap_or(defaults);
    let unit = UnitKey {
        subject_id: row.subject_id,
        app_id: row.app_id,
        os: row.os.clone(),
        platform_code: row.platform_code.clone(),
    };
    let lookback = Lookback::ending(row.eval_date, lookback_days);
    let (spent, installs) = tokio::try_join!(
        delivery::campaign_cumulative(pool, &unit, lookback),
        cohort::campaign_installs_until(pool, &unit, lookback),
    )?;
    let installs_seen = match installs.totals().attributed_installs {
        Reading::Known(count) => Some(count),
        Reading::Pending => None,
    };
    let gate =
        |code: GateCode, gate: Gate, observed: Option<Decimal>, threshold: Decimal| -> Result<GateDetail, ApiError> {
            Ok(GateDetail {
                gate: code,
                passed: row.gate_passed(gate).unwrap_or(false),
                observed: observed.map(output::ratio_value).transpose()?,
                threshold: output::threshold(threshold)?,
            })
        };
    let gates = vec![
        gate(
            GateCode::G1,
            Gate::Days,
            Some(Decimal::from(spent.active_days)),
            Decimal::from(thresholds.min_days),
        )?,
        gate(
            GateCode::G2,
            Gate::Spend,
            Some(spent.spend_usd),
            thresholds.min_spend_usd,
        )?,
        gate(GateCode::G3, Gate::Installs, installs_seen, thresholds.min_installs)?,
        gate(GateCode::G4, Gate::Trust, row.data_trust, thresholds.min_data_trust)?,
        gate(GateCode::G5, Gate::Stability, None, thresholds.min_good_time_ratio)?,
    ];
    Ok(EvaluationDetail {
        evaluation_id: output::uuid(row.id)?,
        eval_date: output::calendar_date(row.eval_date)?,
        formula_version_id: output::uuid(row.formula_version_id)?,
        cohort_age: output::closed_required(&row.cohort_age, "Cohort Age")?,
        score: row.score(),
        opportunity: row.opportunity(),
        label: output::closed_required(&row.label, "Label")?,
        peer_size: output::count_i64(i64::from(row.peer_size))?,
        data_trust: row.data_trust(),
        platform_only: row.platform_only,
        components: ComponentScores {
            s_rev: row.component("rev"),
            s_acq: row.component("acq"),
            s_conv: row.component("conv"),
            s_ret: row.component("ret"),
            s_stab: row.component("stab"),
            s_trust: row.component("trust"),
        },
        gates: output::list_exact(gates)?,
    })
}
