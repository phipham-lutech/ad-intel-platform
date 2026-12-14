use std::collections::HashMap;

use async_trait::async_trait;
use sqlx::PgPool;
use sqlx::types::Uuid;

use crate::ingest::error::Transient;
use crate::ingest::rows::Os;

// The App an Adjust app token belongs to. An App is one Store ID on one OS, so the token also tells the OS.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AppRef {
    pub app_id: Uuid,
    pub os: Os,
}

// A Campaign we track. `app_id` is None while the Campaign is unmapped (spec 7.5b): Adjust's app token then decides.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CampaignRef {
    pub campaign_id: Uuid,
    pub app_id: Option<Uuid>,
}

// A Creative Identity reachable from an Adjust creative id. `campaign_id` is set when the id is an ad of that Campaign
// and None when it is a Platform Media reference, which is not scoped to a Campaign.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CreativeRef {
    pub creative_id: Uuid,
    pub campaign_id: Option<Uuid>,
}

// Lookups the matcher needs, each one a single round trip for all the keys of a batch.
#[async_trait]
pub trait AdjustDirectory: Send + Sync {
    // adjust_app_map: Adjust app token to App.
    async fn apps_by_token(&self, tokens: &[String]) -> Result<HashMap<String, AppRef>, Transient>;
    // adjust_campaign_map: the admin's explicit mapping of an Adjust campaign key to a Campaign.
    async fn campaigns_by_adjust_key(&self, keys: &[String]) -> Result<HashMap<String, Vec<CampaignRef>>, Transient>;
    // campaigns.external_id: Adjust's campaign_id_network is the id the Ad Platform gave the Campaign.
    async fn campaigns_by_external_id(&self, ids: &[String]) -> Result<HashMap<String, Vec<CampaignRef>>, Transient>;
    // ads.external_id and platform_media.external_ref that belong to a Creative Identity.
    async fn creatives_by_external_id(&self, ids: &[String]) -> Result<HashMap<String, Vec<CreativeRef>>, Transient>;
}

fn lookup_failure(stage: &'static str, err: sqlx::Error) -> Transient {
    Transient::new(stage, err.to_string())
}

fn group<T>(rows: impl IntoIterator<Item = (String, T)>) -> HashMap<String, Vec<T>> {
    let mut grouped: HashMap<String, Vec<T>> = HashMap::new();
    for (key, value) in rows {
        grouped.entry(key).or_default().push(value);
    }
    grouped
}

pub struct PgAdjustDirectory {
    pool: PgPool,
}

impl PgAdjustDirectory {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl AdjustDirectory for PgAdjustDirectory {
    async fn apps_by_token(&self, tokens: &[String]) -> Result<HashMap<String, AppRef>, Transient> {
        let rows: Vec<(String, Uuid, String)> = sqlx::query_as(
            "SELECT m.adjust_app_token, a.id, a.os FROM adjust_app_map m JOIN apps a ON a.id = m.app_id \
             WHERE m.adjust_app_token = ANY($1)",
        )
        .bind(tokens)
        .fetch_all(&self.pool)
        .await
        .map_err(|err| lookup_failure("adjust_app_lookup", err))?;
        rows.into_iter()
            .map(|(token, app_id, os)| {
                let os = Os::parse(&os)
                    .ok_or_else(|| Transient::new("adjust_app_lookup", format!("app {app_id} has os {os:?}")))?;
                Ok((token, AppRef { app_id, os }))
            })
            .collect()
    }

    async fn campaigns_by_adjust_key(&self, keys: &[String]) -> Result<HashMap<String, Vec<CampaignRef>>, Transient> {
        let rows: Vec<(String, Uuid, Option<Uuid>)> = sqlx::query_as(
            "SELECT m.adjust_campaign_key, c.id, c.app_id FROM adjust_campaign_map m \
             JOIN campaigns c ON c.id = m.campaign_id WHERE m.adjust_campaign_key = ANY($1)",
        )
        .bind(keys)
        .fetch_all(&self.pool)
        .await
        .map_err(|err| lookup_failure("adjust_campaign_map_lookup", err))?;
        Ok(group(rows.into_iter().map(|(key, campaign_id, app_id)| {
            (key, CampaignRef { campaign_id, app_id })
        })))
    }

    async fn campaigns_by_external_id(&self, ids: &[String]) -> Result<HashMap<String, Vec<CampaignRef>>, Transient> {
        let rows: Vec<(String, Uuid, Option<Uuid>)> =
            sqlx::query_as("SELECT external_id, id, app_id FROM campaigns WHERE external_id = ANY($1)")
                .bind(ids)
                .fetch_all(&self.pool)
                .await
                .map_err(|err| lookup_failure("campaign_lookup", err))?;
        Ok(group(rows.into_iter().map(|(key, campaign_id, app_id)| {
            (key, CampaignRef { campaign_id, app_id })
        })))
    }

    async fn creatives_by_external_id(&self, ids: &[String]) -> Result<HashMap<String, Vec<CreativeRef>>, Transient> {
        let ads: Vec<(String, Uuid, Uuid)> = sqlx::query_as(
            "SELECT a.external_id, a.campaign_id, pm.creative_id FROM ads a \
             JOIN platform_media pm ON pm.id = a.platform_media_id \
             WHERE a.external_id = ANY($1) AND pm.creative_id IS NOT NULL",
        )
        .bind(ids)
        .fetch_all(&self.pool)
        .await
        .map_err(|err| lookup_failure("creative_ad_lookup", err))?;
        let media: Vec<(String, Uuid)> = sqlx::query_as(
            "SELECT external_ref, creative_id FROM platform_media \
             WHERE external_ref = ANY($1) AND creative_id IS NOT NULL",
        )
        .bind(ids)
        .fetch_all(&self.pool)
        .await
        .map_err(|err| lookup_failure("creative_media_lookup", err))?;
        let from_ads = ads.into_iter().map(|(key, campaign_id, creative_id)| {
            (
                key,
                CreativeRef {
                    creative_id,
                    campaign_id: Some(campaign_id),
                },
            )
        });
        let from_media = media.into_iter().map(|(key, creative_id)| {
            (
                key,
                CreativeRef {
                    creative_id,
                    campaign_id: None,
                },
            )
        });
        Ok(group(from_ads.chain(from_media)))
    }
}

// An in-memory directory for tests of this crate and of the writer.
#[derive(Default)]
pub struct StaticAdjustDirectory {
    apps: HashMap<String, AppRef>,
    by_adjust_key: HashMap<String, Vec<CampaignRef>>,
    by_external_id: HashMap<String, Vec<CampaignRef>>,
    creatives: HashMap<String, Vec<CreativeRef>>,
}

impl StaticAdjustDirectory {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_app(mut self, token: &str, app: AppRef) -> Self {
        self.apps.insert(token.to_owned(), app);
        self
    }

    pub fn with_adjust_key(mut self, key: &str, campaign: CampaignRef) -> Self {
        self.by_adjust_key.entry(key.to_owned()).or_default().push(campaign);
        self
    }

    pub fn with_campaign(mut self, external_id: &str, campaign: CampaignRef) -> Self {
        self.by_external_id
            .entry(external_id.to_owned())
            .or_default()
            .push(campaign);
        self
    }

    pub fn with_creative(mut self, external_id: &str, creative: CreativeRef) -> Self {
        self.creatives.entry(external_id.to_owned()).or_default().push(creative);
        self
    }
}

fn pick<T: Clone>(map: &HashMap<String, T>, keys: &[String]) -> HashMap<String, T> {
    keys.iter()
        .filter_map(|key| map.get(key).map(|value| (key.clone(), value.clone())))
        .collect()
}

#[async_trait]
impl AdjustDirectory for StaticAdjustDirectory {
    async fn apps_by_token(&self, tokens: &[String]) -> Result<HashMap<String, AppRef>, Transient> {
        Ok(pick(&self.apps, tokens))
    }

    async fn campaigns_by_adjust_key(&self, keys: &[String]) -> Result<HashMap<String, Vec<CampaignRef>>, Transient> {
        Ok(pick(&self.by_adjust_key, keys))
    }

    async fn campaigns_by_external_id(&self, ids: &[String]) -> Result<HashMap<String, Vec<CampaignRef>>, Transient> {
        Ok(pick(&self.by_external_id, ids))
    }

    async fn creatives_by_external_id(&self, ids: &[String]) -> Result<HashMap<String, Vec<CreativeRef>>, Transient> {
        Ok(pick(&self.creatives, ids))
    }
}
