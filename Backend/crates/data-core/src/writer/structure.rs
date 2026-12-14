use std::collections::{BTreeSet, HashMap};

use sqlx::PgConnection;
use sqlx::types::Uuid;

use super::copy::StagedRow;
use super::failure::Failure;
use crate::ingest::rows::DeliveryFact;

// Placeholders of a campaign or ad that delivery rows reached before the structure sync did. The sync (FR-ING-02)
// replaces them with the real name and status; Spend is never held back for it.
const PLACEHOLDER_STATUS: &str = "unknown";

#[derive(Debug, Clone, Copy)]
struct CampaignRow {
    id: Uuid,
    app_id: Option<Uuid>,
}

// The catalog rows the delivery rows of one batch point at.
pub(super) struct Resolved {
    campaigns: HashMap<String, CampaignRow>,
    ads: HashMap<(Uuid, String), Uuid>,
}

impl Resolved {
    pub(super) fn stage<'a>(&self, fact: &'a DeliveryFact) -> Result<StagedRow<'a>, Failure> {
        let campaign = self
            .campaigns
            .get(&fact.campaign_external_id)
            .ok_or_else(|| Failure::Invalid(format!("campaign {} was not resolved", fact.campaign_external_id)))?;
        let ad_id = self
            .ads
            .get(&(campaign.id, fact.ad_external_id.clone()))
            .ok_or_else(|| Failure::Invalid(format!("ad {} was not resolved", fact.ad_external_id)))?;
        Ok(StagedRow {
            fact,
            ad_id: *ad_id,
            campaign_id: campaign.id,
            app_id: campaign.app_id,
        })
    }
}

// Finds the campaigns and ads of `facts`, creating placeholders for the unknown ones. A campaign created here has no
// App, so its Spend stays out of Cost Export (spec 7.5b) and an unmapped_campaign alert tells Data Health about it.
pub(super) async fn resolve(
    conn: &mut PgConnection,
    platform: &str,
    ad_account_id: Uuid,
    facts: &[&DeliveryFact],
) -> Result<Resolved, sqlx::Error> {
    let campaign_ids: Vec<String> = facts
        .iter()
        .map(|fact| fact.campaign_external_id.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let created: Vec<Uuid> = sqlx::query_scalar(
        "INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status) \
         SELECT $1, $2, t.external_id, t.external_id, $4 FROM unnest($3::text[]) AS t(external_id) \
         ON CONFLICT (platform_code, external_id) DO NOTHING RETURNING id",
    )
    .bind(platform)
    .bind(ad_account_id)
    .bind(&campaign_ids)
    .bind(PLACEHOLDER_STATUS)
    .fetch_all(&mut *conn)
    .await?;
    if !created.is_empty() {
        sqlx::query(
            "INSERT INTO data_health_alerts (kind, ref) \
             SELECT 'unmapped_campaign', jsonb_build_object('campaign_id', c::text) FROM unnest($1::uuid[]) AS c \
             ON CONFLICT (kind, ref) WHERE status = 'open' DO NOTHING",
        )
        .bind(&created)
        .execute(&mut *conn)
        .await?;
    }
    let found: Vec<(String, Uuid, Option<Uuid>)> = sqlx::query_as(
        "SELECT external_id, id, app_id FROM campaigns WHERE platform_code = $1 AND external_id = ANY($2)",
    )
    .bind(platform)
    .bind(&campaign_ids)
    .fetch_all(&mut *conn)
    .await?;
    let campaigns: HashMap<String, CampaignRow> = found
        .into_iter()
        .map(|(external_id, id, app_id)| (external_id, CampaignRow { id, app_id }))
        .collect();

    let wanted: BTreeSet<(Uuid, String)> = facts
        .iter()
        .filter_map(|fact| {
            campaigns
                .get(&fact.campaign_external_id)
                .map(|campaign| (campaign.id, fact.ad_external_id.clone()))
        })
        .collect();
    let (ad_campaigns, ad_externals): (Vec<Uuid>, Vec<String>) = wanted.into_iter().unzip();
    sqlx::query(
        "INSERT INTO ads (campaign_id, external_id, name, status) \
         SELECT t.campaign_id, t.external_id, t.external_id, $3 \
         FROM unnest($1::uuid[], $2::text[]) AS t(campaign_id, external_id) \
         ON CONFLICT (campaign_id, external_id) DO NOTHING",
    )
    .bind(&ad_campaigns)
    .bind(&ad_externals)
    .bind(PLACEHOLDER_STATUS)
    .execute(&mut *conn)
    .await?;
    let found_ads: Vec<(Uuid, String, Uuid)> = sqlx::query_as(
        "SELECT a.campaign_id, a.external_id, a.id FROM ads a \
         JOIN unnest($1::uuid[], $2::text[]) AS t(campaign_id, external_id) \
           ON t.campaign_id = a.campaign_id AND t.external_id = a.external_id",
    )
    .bind(&ad_campaigns)
    .bind(&ad_externals)
    .fetch_all(&mut *conn)
    .await?;
    let ads = found_ads
        .into_iter()
        .map(|(campaign_id, external_id, id)| ((campaign_id, external_id), id))
        .collect();
    Ok(Resolved { campaigns, ads })
}
