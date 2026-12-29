use std::collections::{HashMap, HashSet};

use contracts::analytics_attribute_performance_v1::AttributeGroupValue;
use contracts::common_v1::CohortAge;
use rust_decimal::Decimal;
use sqlx::PgPool;
use sqlx::types::Uuid;

use super::{HOOK_SECONDS, Traits, Unit};
use crate::eval::lift::{AttributeReading, AttributeSource};
use crate::http::analytics::cohort::{self, CohortCell};
use crate::http::analytics::delivery;
use crate::http::analytics::error::ApiError;
use crate::http::analytics::input::{Scope, Window};

// The (Creative, App, OS, Ad Platform) units with Delivery in the scope and range, as the Creative list reads them,
// each with its Cohort rows at `age`. Cohorts of a unit with no Delivery in the range are left out, as there.
pub async fn units(pool: &PgPool, scope: &Scope, window: Window, age: CohortAge) -> Result<Vec<Unit>, ApiError> {
    let (rows, cohorts) = tokio::try_join!(
        delivery::creatives(pool, scope, window, &[]),
        cohort::creatives(pool, scope, window, age),
    )?;
    let ids: Vec<Uuid> = rows.iter().map(|row| row.creative_id).collect();
    let video = video_pairs(pool, &ids).await?;
    let mut cells: HashMap<(Uuid, Uuid, String, String), CohortCell> = HashMap::new();
    for row in cohorts {
        cells
            .entry((row.creative_id, row.app_id, row.os, row.platform_code))
            .or_default()
            .merge(&row.cell.into());
    }
    Ok(rows
        .into_iter()
        .map(|row| {
            let key = (row.creative_id, row.app_id, row.os, row.platform_code);
            let cohort = cells.remove(&key).unwrap_or_default();
            let (creative_id, _, _, platform_code) = key;
            Unit {
                creative_id,
                delivery: row.cell,
                cohort,
                video: video.contains(&(creative_id, platform_code)),
            }
        })
        .collect())
}

async fn video_pairs(pool: &PgPool, ids: &[Uuid]) -> Result<HashSet<(Uuid, String)>, ApiError> {
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT DISTINCT m.creative_id, m.platform_code FROM platform_media m \
         WHERE m.creative_id = ANY($1) AND m.kind = 'video'",
    )
    .bind(ids)
    .fetch_all(pool)
    .await?;
    Ok(rows.into_iter().collect())
}

// The effective Creative Attributes of the Creatives. A source this build does not know is skipped, not trusted, and so
// is a value that is no catalog slug (free text of an enrichment, say): it could not be answered, so its unit counts as
// unknown instead of failing the whole answer.
pub async fn traits(pool: &PgPool, ids: &[Uuid]) -> Result<Traits, ApiError> {
    let rows: Vec<(Uuid, String, String, String, Decimal)> = sqlx::query_as(
        "SELECT e.creative_id, e.attribute, e.value, e.source, e.confidence FROM creative_attributes_effective e \
         WHERE e.creative_id = ANY($1)",
    )
    .bind(ids)
    .fetch_all(pool)
    .await?;
    Ok(Traits::from_readings(rows.into_iter().filter_map(
        |(creative_id, attribute, value, source, confidence)| {
            if attribute != HOOK_SECONDS && AttributeGroupValue::try_from(value.clone()).is_err() {
                tracing::warn!(%creative_id, attribute, value, "Creative Attribute value is not a slug; read as unknown");
                return None;
            }
            AttributeSource::parse(&source).map(|source| {
                let reading = AttributeReading {
                    attribute,
                    value,
                    source,
                    confidence,
                };
                (creative_id, reading)
            })
        },
    )))
}

pub fn creative_ids(units: &[Unit]) -> Vec<Uuid> {
    let mut ids: Vec<Uuid> = units.iter().map(|unit| unit.creative_id).collect();
    ids.sort_unstable();
    ids.dedup();
    ids
}
