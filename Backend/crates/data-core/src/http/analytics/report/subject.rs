use sqlx::types::Uuid;
use sqlx::{FromRow, PgPool};

use super::super::error::ApiError;
use super::super::input::{Scope, Window};

// The ids of the Platform Media of a Creative: those that point at it, and those a creative link ties to it. An array
// of ids lets Postgres look each one up by index; the same rule written as "creative_id = $1 OR EXISTS (...)" reads
// the whole table.
pub const LINKED_MEDIA_IDS: &str = "ARRAY(SELECT own.id FROM platform_media own WHERE own.creative_id = $1 \
     UNION SELECT cl.platform_media_id FROM creative_links cl WHERE cl.creative_id = $1)";

// What a report needs to know about its Campaign or Creative besides the numbers: whose pulls date it, and whether
// Hook Rate applies.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub ad_accounts: Vec<Uuid>,
    pub app_ids: Vec<Uuid>,
    pub video: bool,
}

#[derive(Debug, FromRow)]
struct CampaignRow {
    ad_account_id: Uuid,
    app_id: Uuid,
}

// The Campaign, only when its current App is inside the App Scope.
pub async fn campaign(pool: &PgPool, scope: &Scope, campaign_id: Uuid) -> Result<Option<Head>, ApiError> {
    let row: Option<CampaignRow> =
        sqlx::query_as("SELECT c.ad_account_id, c.app_id FROM campaigns c WHERE c.id = $1 AND c.app_id = ANY($2)")
            .bind(campaign_id)
            .bind(&scope.app_ids[..])
            .fetch_optional(pool)
            .await?;
    Ok(row.map(|row| Head {
        ad_accounts: vec![row.ad_account_id],
        app_ids: vec![row.app_id],
        video: true,
    }))
}

#[derive(Debug, FromRow)]
struct CreativeRow {
    ad_accounts: Vec<Uuid>,
    app_ids: Vec<Uuid>,
    video: bool,
}

// The Creative, with the Apps of the scope it ran for in the range. api has already checked the user may see it.
pub async fn creative(
    pool: &PgPool,
    scope: &Scope,
    window: Window,
    creative_id: Uuid,
) -> Result<Option<Head>, ApiError> {
    let sql = format!(
        "SELECT \
           ARRAY(SELECT DISTINCT pm.ad_account_id FROM platform_media pm \
                   WHERE pm.id = ANY({LINKED_MEDIA_IDS})) AS ad_accounts, \
           ARRAY(SELECT DISTINCT d.app_id FROM agg_creative_daily d WHERE d.creative_id = $1 \
                   AND d.app_id = ANY($2) AND d.reporting_date BETWEEN $3 AND $4) AS app_ids, \
           EXISTS (SELECT 1 FROM platform_media pm \
                   WHERE pm.id = ANY({LINKED_MEDIA_IDS}) AND pm.kind = 'video') AS video \
         FROM creatives c WHERE c.id = $1"
    );
    let row: Option<CreativeRow> = sqlx::query_as(&sql)
        .bind(creative_id)
        .bind(&scope.app_ids[..])
        .bind(window.from)
        .bind(window.to)
        .fetch_optional(pool)
        .await?;
    Ok(row.map(|row| Head {
        ad_accounts: row.ad_accounts,
        app_ids: row.app_ids,
        video: row.video,
    }))
}
