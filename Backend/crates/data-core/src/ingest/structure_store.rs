use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use async_trait::async_trait;
use sqlx::types::Uuid;
use sqlx::{PgPool, Postgres, Row, Transaction};

use super::events::{EventPublisher, platform_mapping_changed};
use super::rows::{FactRow, NormalizedBatch, Os, StructureFact};
use super::sink::{BatchSink, SinkError};
use super::structure::{SourceAd, SourceCampaign, SourceMedia, SourceStructure};
use super::structure_plan::{
    KnownApp, MappingPlan, MappingSource, StoredMapping, discoverable_apps, plan_mapping, resolve_app,
};

// Rows per statement: large enough that a 4,500 Campaign Ad Account is a handful of round trips, small enough to keep
// each statement and its bind arrays modest.
const CHUNK: usize = 5_000;

const CONFLICT_ALERT: &str = "app_mapping_conflict";

// A Campaign whose App changed because the platform now names another one. The store announces each one as
// `mapping.changed` on the events stream before it commits, so the Fact rows, the rollup and the Cost Export cache of
// that Campaign follow (spec 7.5b).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppChange {
    pub campaign_id: Uuid,
    pub campaign_external_id: String,
    pub previous_app_id: Option<Uuid>,
    pub app_id: Option<Uuid>,
}

// What one structure payload changed. A repeated payload changes nothing, so every count is then zero.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StructureReport {
    pub campaigns_written: u64,
    pub ads_written: u64,
    pub media_written: u64,
    pub app_changes: Vec<AppChange>,
    // Campaigns an admin assigned by hand while the platform names another App; their alert is open.
    pub conflicts: Vec<String>,
}

// Upserts the Campaign, Ad and Platform Media of one Ad Account (FR-ING-02). Identity is the platform external id; a
// name or status change updates the row, an unchanged row is not touched.
#[async_trait]
pub trait StructureStore: Send + Sync {
    async fn apply(&self, ad_account_id: Uuid, fact: &StructureFact) -> Result<StructureReport, SinkError>;
}

pub struct PgStructureStore {
    pool: PgPool,
    events: Arc<dyn EventPublisher>,
}

impl PgStructureStore {
    pub fn new(pool: PgPool, events: Arc<dyn EventPublisher>) -> Self {
        Self { pool, events }
    }

    // Published while the transaction is still open: when publishing fails the new mapping rolls back and the message
    // is retried, so a change is never stored without its event. A commit that fails after publishing leaves an event
    // for a mapping that did not change, which the recompute absorbs.
    async fn announce(&self, tx: &mut Transaction<'_, Postgres>, changes: &[AppChange]) -> Result<(), SinkError> {
        if changes.is_empty() {
            return Ok(());
        }
        let count = i32::try_from(changes.len()).map_err(|err| SinkError::Rejected(err.to_string()))?;
        let (ids, occurred_at): (Vec<Uuid>, chrono::DateTime<chrono::Utc>) =
            sqlx::query_as("SELECT array_agg(gen_random_uuid()), now() FROM generate_series(1, $1)")
                .bind(count)
                .fetch_one(&mut **tx)
                .await
                .map_err(classify)?;
        for (change, event_id) in changes.iter().zip(ids) {
            let event = platform_mapping_changed(
                event_id,
                occurred_at,
                change.campaign_id,
                change.previous_app_id,
                change.app_id,
            )
            .map_err(|err| SinkError::Rejected(err.to_string()))?;
            self.events
                .publish(&event)
                .await
                .map_err(|err| SinkError::Transient(err.to_string()))?;
        }
        Ok(())
    }
}

fn classify(err: sqlx::Error) -> SinkError {
    // Integrity (23xxx) and data (22xxx) violations come from the payload and never go away on retry.
    let permanent = match &err {
        sqlx::Error::Database(db) => db
            .code()
            .is_some_and(|code| code.starts_with("23") || code.starts_with("22")),
        _ => false,
    };
    if permanent {
        SinkError::Rejected(err.to_string())
    } else {
        SinkError::Transient(err.to_string())
    }
}

#[async_trait]
impl StructureStore for PgStructureStore {
    async fn apply(&self, ad_account_id: Uuid, fact: &StructureFact) -> Result<StructureReport, SinkError> {
        let mut tx = self.pool.begin().await.map_err(classify)?;
        let report = apply_in(&mut tx, ad_account_id, fact).await?;
        self.announce(&mut tx, &report.app_changes).await?;
        tx.commit().await.map_err(classify)?;
        Ok(report)
    }
}

// Two payloads may be stored at once and name the same rows in different orders. Every transaction locks rows in the
// order of their external id, so one waits for the other instead of both waiting forever (a deadlock).
fn in_lock_order(structure: &SourceStructure) -> SourceStructure {
    let mut ordered = structure.clone();
    ordered.campaigns.sort_by(|a, b| a.external_id.cmp(&b.external_id));
    ordered.media.sort_by(|a, b| a.external_ref.cmp(&b.external_ref));
    ordered
}

async fn apply_in(
    tx: &mut Transaction<'_, Postgres>,
    ad_account_id: Uuid,
    fact: &StructureFact,
) -> Result<StructureReport, SinkError> {
    let platform = fact.platform_code.as_str();
    let structure = &in_lock_order(&fact.structure);

    let media_written = write_media(tx, platform, ad_account_id, &structure.media).await?;
    let media_ids = media_ids(tx, platform, ad_account_id, &structure.media).await?;

    let planned = plan_campaigns(tx, platform, &structure.campaigns).await?;
    let campaigns_written = write_campaigns(tx, platform, ad_account_id, &structure.campaigns, &planned).await?;
    let mut app_changes = Vec::new();
    let mut conflicts = Vec::new();
    for (campaign, plan) in structure.campaigns.iter().zip(&planned) {
        if plan.plan.changed
            && let Some((stored, previous_app_id)) = plan.stored
        {
            app_changes.push(AppChange {
                campaign_id: stored,
                campaign_external_id: campaign.external_id.clone(),
                previous_app_id,
                app_id: plan.plan.app_id,
            });
        }
        if plan.plan.conflict {
            conflicts.push(campaign.external_id.clone());
        }
    }
    let conflicting: Vec<Uuid> = planned
        .iter()
        .filter(|plan| plan.plan.conflict)
        .filter_map(|plan| plan.stored.map(|(id, _)| id))
        .collect();
    raise_conflicts(tx, &conflicting).await?;

    let ads_written = write_ads(tx, platform, ad_account_id, &structure.ads, &media_ids).await?;
    Ok(StructureReport {
        campaigns_written,
        ads_written,
        media_written,
        app_changes,
        conflicts,
    })
}

struct PlannedCampaign {
    plan: MappingPlan,
    // The row id and its App before this payload, when the Campaign already existed.
    stored: Option<(Uuid, Option<Uuid>)>,
}

async fn plan_campaigns(
    tx: &mut Transaction<'_, Postgres>,
    platform: &str,
    campaigns: &[SourceCampaign],
) -> Result<Vec<PlannedCampaign>, SinkError> {
    if campaigns.is_empty() {
        return Ok(Vec::new());
    }
    let store_ids: Vec<String> = campaigns
        .iter()
        .filter_map(|campaign| campaign.app.as_ref())
        .flat_map(|app| {
            app.store_id
                .iter()
                .cloned()
                .chain(std::iter::once(app.platform_app_id.clone()))
        })
        .collect();
    discover_apps(tx, campaigns).await?;
    let apps = load_apps(tx, &store_ids).await?;

    let mut stored: HashMap<String, (Uuid, StoredMapping)> = HashMap::new();
    for chunk in campaigns.chunks(CHUNK) {
        let ids: Vec<&str> = chunk.iter().map(|campaign| campaign.external_id.as_str()).collect();
        // The lock keeps a manual App assignment made through the API from being overwritten by this payload.
        let rows = sqlx::query(
            "SELECT id, external_id, app_id, app_mapping_source FROM campaigns \
             WHERE platform_code = $1 AND external_id = ANY($2) \
             ORDER BY external_id COLLATE \"C\" FOR UPDATE",
        )
        .bind(platform)
        .bind(&ids)
        .fetch_all(&mut **tx)
        .await
        .map_err(classify)?;
        for row in rows {
            let source: String = row.get("app_mapping_source");
            stored.insert(
                row.get("external_id"),
                (
                    row.get("id"),
                    StoredMapping {
                        app_id: row.get("app_id"),
                        source: MappingSource::parse(&source),
                    },
                ),
            );
        }
    }
    Ok(campaigns
        .iter()
        .map(|campaign| {
            let resolved = campaign.app.as_ref().and_then(|app| resolve_app(app, &apps));
            let known = stored.get(&campaign.external_id);
            PlannedCampaign {
                plan: plan_mapping(known.map(|(_, mapping)| *mapping), resolved),
                stored: known.map(|(id, mapping)| (*id, mapping.app_id)),
            }
        })
        .collect())
}

// An App the payload names by store link and the catalog lacks is added, named by its store id and without
// monetization, so its Campaigns are mapped in this same payload instead of waiting for an admin to register it. The
// admin renames it and sets its monetization; until then Evaluation skips it. An App already there is left untouched.
async fn discover_apps(tx: &mut Transaction<'_, Postgres>, campaigns: &[SourceCampaign]) -> Result<(), SinkError> {
    let mut found = discoverable_apps(campaigns.iter().filter_map(|campaign| campaign.app.as_ref()));
    if found.is_empty() {
        return Ok(());
    }
    // Same lock order in every transaction, see `in_lock_order`: Ad Accounts share Apps.
    found.sort_by(|(a, a_os), (b, b_os)| (a, a_os.as_str()).cmp(&(b, b_os.as_str())));
    let store_ids: Vec<&str> = found.iter().map(|(id, _)| id.as_str()).collect();
    let oses: Vec<&str> = found.iter().map(|(_, os)| os.as_str()).collect();
    sqlx::query(
        "INSERT INTO apps (store_id, os, name) SELECT id, os, id FROM UNNEST($1::text[], $2::text[]) AS f(id, os) \
         ON CONFLICT (store_id, os) DO NOTHING",
    )
    .bind(&store_ids)
    .bind(&oses)
    .execute(&mut **tx)
    .await
    .map_err(classify)?;
    Ok(())
}

async fn load_apps(tx: &mut Transaction<'_, Postgres>, store_ids: &[String]) -> Result<Vec<KnownApp>, SinkError> {
    if store_ids.is_empty() {
        return Ok(Vec::new());
    }
    let unique: Vec<&str> = store_ids
        .iter()
        .map(String::as_str)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let rows = sqlx::query("SELECT id, store_id, os FROM apps WHERE store_id = ANY($1)")
        .bind(&unique)
        .fetch_all(&mut **tx)
        .await
        .map_err(classify)?;
    Ok(rows
        .into_iter()
        .filter_map(|row| {
            let os: String = row.get("os");
            Some(KnownApp {
                id: row.get("id"),
                store_id: row.get("store_id"),
                os: Os::parse(&os)?,
            })
        })
        .collect())
}

async fn write_campaigns(
    tx: &mut Transaction<'_, Postgres>,
    platform: &str,
    ad_account_id: Uuid,
    campaigns: &[SourceCampaign],
    planned: &[PlannedCampaign],
) -> Result<u64, SinkError> {
    let mut written = 0;
    for (chunk, plans) in campaigns.chunks(CHUNK).zip(planned.chunks(CHUNK)) {
        let ids: Vec<&str> = chunk.iter().map(|campaign| campaign.external_id.as_str()).collect();
        let apps: Vec<Option<Uuid>> = plans.iter().map(|plan| plan.plan.app_id).collect();
        let sources: Vec<&str> = plans.iter().map(|plan| plan.plan.source.as_str()).collect();
        let names: Vec<&str> = chunk.iter().map(|campaign| campaign.name.as_str()).collect();
        let statuses: Vec<&str> = chunk.iter().map(|campaign| campaign.status.as_str()).collect();
        let windows: Vec<Option<&str>> = chunk
            .iter()
            .map(|campaign| campaign.attribution_window.as_deref())
            .collect();
        let result = sqlx::query(
            "INSERT INTO campaigns (platform_code, ad_account_id, external_id, app_id, app_mapping_source, name, \
                                    status, attribution_window) \
             SELECT $1, $2, t.external_id, t.app_id, t.source, t.name, t.status, t.attr_window \
             FROM UNNEST($3::text[], $4::uuid[], $5::text[], $6::text[], $7::text[], $8::text[]) \
                  AS t(external_id, app_id, source, name, status, attr_window) \
             ON CONFLICT (platform_code, external_id) DO UPDATE SET \
                 app_id = EXCLUDED.app_id, app_mapping_source = EXCLUDED.app_mapping_source, \
                 name = EXCLUDED.name, status = EXCLUDED.status, \
                 attribution_window = COALESCE(EXCLUDED.attribution_window, campaigns.attribution_window) \
             WHERE (campaigns.app_id, campaigns.app_mapping_source, campaigns.name, campaigns.status, \
                    campaigns.attribution_window) \
                   IS DISTINCT FROM (EXCLUDED.app_id, EXCLUDED.app_mapping_source, EXCLUDED.name, EXCLUDED.status, \
                                     COALESCE(EXCLUDED.attribution_window, campaigns.attribution_window))",
        )
        .bind(platform)
        .bind(ad_account_id)
        .bind(&ids)
        .bind(&apps)
        .bind(&sources)
        .bind(&names)
        .bind(&statuses)
        .bind(&windows)
        .execute(&mut **tx)
        .await
        .map_err(classify)?;
        written += result.rows_affected();
    }
    Ok(written)
}

async fn raise_conflicts(tx: &mut Transaction<'_, Postgres>, campaign_ids: &[Uuid]) -> Result<(), SinkError> {
    if campaign_ids.is_empty() {
        return Ok(());
    }
    // One open alert per Campaign: the partial unique index on (kind, ref) turns a repeat into no row.
    sqlx::query(
        "INSERT INTO data_health_alerts (kind, ref) \
         SELECT $1, jsonb_build_object('campaign_id', id::text) FROM UNNEST($2::uuid[]) AS t(id) \
         ON CONFLICT DO NOTHING",
    )
    .bind(CONFLICT_ALERT)
    .bind(campaign_ids)
    .execute(&mut **tx)
    .await
    .map_err(classify)?;
    Ok(())
}

async fn write_media(
    tx: &mut Transaction<'_, Postgres>,
    platform: &str,
    ad_account_id: Uuid,
    media: &[SourceMedia],
) -> Result<u64, SinkError> {
    let mut written = 0;
    for chunk in media.chunks(CHUNK) {
        let refs: Vec<&str> = chunk.iter().map(|item| item.external_ref.as_str()).collect();
        let kinds: Vec<&str> = chunk.iter().map(|item| item.kind.as_str()).collect();
        let thumbnails: Vec<Option<&str>> = chunk.iter().map(|item| item.thumbnail_url.as_deref()).collect();
        let result = sqlx::query(
            "INSERT INTO platform_media (platform_code, ad_account_id, external_ref, kind, thumbnail_url) \
             SELECT $1, $2, t.external_ref, t.kind, t.thumbnail_url \
             FROM UNNEST($3::text[], $4::text[], $5::text[]) AS t(external_ref, kind, thumbnail_url) \
             ON CONFLICT (platform_code, ad_account_id, external_ref) DO UPDATE SET \
                 kind = EXCLUDED.kind, \
                 thumbnail_url = COALESCE(EXCLUDED.thumbnail_url, platform_media.thumbnail_url) \
             WHERE (platform_media.kind, platform_media.thumbnail_url) \
                   IS DISTINCT FROM (EXCLUDED.kind, COALESCE(EXCLUDED.thumbnail_url, platform_media.thumbnail_url))",
        )
        .bind(platform)
        .bind(ad_account_id)
        .bind(&refs)
        .bind(&kinds)
        .bind(&thumbnails)
        .execute(&mut **tx)
        .await
        .map_err(classify)?;
        written += result.rows_affected();
    }
    Ok(written)
}

async fn media_ids(
    tx: &mut Transaction<'_, Postgres>,
    platform: &str,
    ad_account_id: Uuid,
    media: &[SourceMedia],
) -> Result<HashMap<String, Uuid>, SinkError> {
    let mut ids = HashMap::with_capacity(media.len());
    for chunk in media.chunks(CHUNK) {
        let refs: Vec<&str> = chunk.iter().map(|item| item.external_ref.as_str()).collect();
        let rows = sqlx::query(
            "SELECT external_ref, id FROM platform_media \
             WHERE platform_code = $1 AND ad_account_id = $2 AND external_ref = ANY($3)",
        )
        .bind(platform)
        .bind(ad_account_id)
        .bind(&refs)
        .fetch_all(&mut **tx)
        .await
        .map_err(classify)?;
        ids.extend(
            rows.into_iter()
                .map(|row| (row.get::<String, _>("external_ref"), row.get::<Uuid, _>("id"))),
        );
    }
    Ok(ids)
}

async fn campaign_ids(
    tx: &mut Transaction<'_, Postgres>,
    platform: &str,
    external_ids: &[&str],
) -> Result<HashMap<String, Uuid>, SinkError> {
    let mut ids = HashMap::with_capacity(external_ids.len());
    for chunk in external_ids.chunks(CHUNK) {
        let rows =
            sqlx::query("SELECT external_id, id FROM campaigns WHERE platform_code = $1 AND external_id = ANY($2)")
                .bind(platform)
                .bind(chunk)
                .fetch_all(&mut **tx)
                .await
                .map_err(classify)?;
        ids.extend(
            rows.into_iter()
                .map(|row| (row.get::<String, _>("external_id"), row.get::<Uuid, _>("id"))),
        );
    }
    Ok(ids)
}

// Placeholder of a Campaign an Ad names but the payload does not list, the same one the delivery writer makes. Meta's
// /campaigns leaves out some Campaigns whose Ads /ads still lists (seen on live payloads); a later payload that lists the
// Campaign replaces the placeholder with its real name, status and App.
const PLACEHOLDER_STATUS: &str = "unknown";

async fn add_placeholder_campaigns(
    tx: &mut Transaction<'_, Postgres>,
    platform: &str,
    ad_account_id: Uuid,
    external_ids: &[&str],
) -> Result<(), SinkError> {
    let created: Vec<Uuid> = sqlx::query_scalar(
        "INSERT INTO campaigns (platform_code, ad_account_id, external_id, name, status) \
         SELECT $1, $2, t.external_id, t.external_id, $4 FROM unnest($3::text[]) AS t(external_id) \
         ON CONFLICT (platform_code, external_id) DO NOTHING RETURNING id",
    )
    .bind(platform)
    .bind(ad_account_id)
    .bind(external_ids)
    .bind(PLACEHOLDER_STATUS)
    .fetch_all(&mut **tx)
    .await
    .map_err(classify)?;
    if !created.is_empty() {
        sqlx::query(
            "INSERT INTO data_health_alerts (kind, ref) \
             SELECT 'unmapped_campaign', jsonb_build_object('campaign_id', c::text) FROM unnest($1::uuid[]) AS c \
             ON CONFLICT (kind, ref) WHERE status = 'open' DO NOTHING",
        )
        .bind(&created)
        .execute(&mut **tx)
        .await
        .map_err(classify)?;
    }
    Ok(())
}

async fn write_ads(
    tx: &mut Transaction<'_, Postgres>,
    platform: &str,
    ad_account_id: Uuid,
    ads: &[SourceAd],
    media_ids: &HashMap<String, Uuid>,
) -> Result<u64, SinkError> {
    if ads.is_empty() {
        return Ok(0);
    }
    let wanted: Vec<&str> = ads
        .iter()
        .map(|ad| ad.campaign_external_id.as_str())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let mut campaigns = campaign_ids(tx, platform, &wanted).await?;
    let mut missing: Vec<&str> = wanted
        .iter()
        .copied()
        .filter(|id| !campaigns.contains_key(*id))
        .collect();
    if !missing.is_empty() {
        missing.sort_unstable();
        add_placeholder_campaigns(tx, platform, ad_account_id, &missing).await?;
        campaigns.extend(campaign_ids(tx, platform, &missing).await?);
    }
    if let Some(orphan) = ads.iter().find(|ad| !campaigns.contains_key(&ad.campaign_external_id)) {
        return Err(SinkError::Rejected(format!(
            "ad {} names {platform} campaign {} which could not be stored",
            orphan.external_id, orphan.campaign_external_id
        )));
    }

    // Same lock order as the delivery writer, which adds placeholder Ads by Campaign id and external id.
    let mut ads: Vec<&SourceAd> = ads.iter().collect();
    ads.sort_by_key(|ad| (campaigns[&ad.campaign_external_id], ad.external_id.as_str()));

    let mut written = 0;
    for chunk in ads.chunks(CHUNK) {
        let campaign_uuids: Vec<Uuid> = chunk.iter().map(|ad| campaigns[&ad.campaign_external_id]).collect();
        let ids: Vec<&str> = chunk.iter().map(|ad| ad.external_id.as_str()).collect();
        let names: Vec<&str> = chunk.iter().map(|ad| ad.name.as_str()).collect();
        let statuses: Vec<&str> = chunk.iter().map(|ad| ad.status.as_str()).collect();
        let previews: Vec<Option<&str>> = chunk.iter().map(|ad| ad.preview_url.as_deref()).collect();
        let media: Vec<Option<Uuid>> = chunk
            .iter()
            .map(|ad| {
                ad.media_ref
                    .as_ref()
                    .and_then(|reference| media_ids.get(reference).copied())
            })
            .collect();
        let result = sqlx::query(
            "INSERT INTO ads (campaign_id, external_id, name, platform_media_id, status, preview_url) \
             SELECT t.campaign_id, t.external_id, t.name, t.media_id, t.status, t.preview_url \
             FROM UNNEST($1::uuid[], $2::text[], $3::text[], $4::uuid[], $5::text[], $6::text[]) \
                  AS t(campaign_id, external_id, name, media_id, status, preview_url) \
             ON CONFLICT (campaign_id, external_id) DO UPDATE SET \
                 name = EXCLUDED.name, status = EXCLUDED.status, \
                 platform_media_id = COALESCE(EXCLUDED.platform_media_id, ads.platform_media_id), \
                 preview_url = COALESCE(EXCLUDED.preview_url, ads.preview_url) \
             WHERE (ads.name, ads.status, ads.platform_media_id, ads.preview_url) \
                   IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.status, \
                                     COALESCE(EXCLUDED.platform_media_id, ads.platform_media_id), \
                                     COALESCE(EXCLUDED.preview_url, ads.preview_url))",
        )
        .bind(&campaign_uuids)
        .bind(&ids)
        .bind(&names)
        .bind(&media)
        .bind(&statuses)
        .bind(&previews)
        .execute(&mut **tx)
        .await
        .map_err(classify)?;
        written += result.rows_affected();
    }
    Ok(written)
}

// Stores the structure rows of a batch before handing the batch to the next sink, so a writer of delivery facts always
// finds the Campaign and Ad rows of the batch it is about to write.
pub struct StructureSink {
    store: Arc<dyn StructureStore>,
    next: Arc<dyn BatchSink>,
}

impl StructureSink {
    pub fn new(store: Arc<dyn StructureStore>, next: Arc<dyn BatchSink>) -> Self {
        Self { store, next }
    }
}

#[async_trait]
impl BatchSink for StructureSink {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        for row in &batch.rows {
            let FactRow::Structure(fact) = row else { continue };
            let ad_account_id = batch.account.ad_account_id.ok_or_else(|| {
                SinkError::Rejected(format!(
                    "ad account {}/{} has no id to attach its structure to",
                    batch.account.source, batch.account.external_id
                ))
            })?;
            let report = self.store.apply(ad_account_id, fact).await?;
            tracing::info!(
                source = %batch.message.source,
                account = %batch.message.account_id,
                campaigns = report.campaigns_written,
                ads = report.ads_written,
                media = report.media_written,
                app_changes = report.app_changes.len(),
                conflicts = report.conflicts.len(),
                "structure stored"
            );
        }
        self.next.write(batch).await
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use contracts::ingest_raw_v1::IngestRaw;

    use super::*;
    use crate::ingest::account::AccountContext;
    use crate::ingest::structure::SourceStructure;
    use crate::ingest::testing::sample_message;

    #[derive(Default)]
    struct RecordingStore {
        applied: Mutex<Vec<(Uuid, usize)>>,
        fail: Mutex<Option<SinkError>>,
    }

    #[async_trait]
    impl StructureStore for RecordingStore {
        async fn apply(&self, ad_account_id: Uuid, fact: &StructureFact) -> Result<StructureReport, SinkError> {
            if let Some(err) = self.fail.lock().unwrap().clone() {
                return Err(err);
            }
            self.applied
                .lock()
                .unwrap()
                .push((ad_account_id, fact.structure.campaigns.len()));
            Ok(StructureReport::default())
        }
    }

    #[derive(Default)]
    struct CountingSink {
        batches: Mutex<usize>,
    }

    #[async_trait]
    impl BatchSink for CountingSink {
        async fn write(&self, _batch: &NormalizedBatch) -> Result<(), SinkError> {
            *self.batches.lock().unwrap() += 1;
            Ok(())
        }
    }

    fn batch(ad_account_id: Option<Uuid>, with_structure: bool) -> NormalizedBatch {
        let message: IngestRaw = sample_message("meta", "act_1", "2026-12-12", false);
        let rows = if with_structure {
            vec![FactRow::Structure(StructureFact {
                platform_code: "meta".to_owned(),
                structure: SourceStructure {
                    campaigns: vec![SourceCampaign {
                        external_id: "c1".to_owned(),
                        name: "C".to_owned(),
                        status: "ACTIVE".to_owned(),
                        attribution_window: None,
                        app: None,
                    }],
                    ..SourceStructure::default()
                },
            })]
        } else {
            Vec::new()
        };
        NormalizedBatch {
            message,
            account: AccountContext {
                source: "meta".to_owned(),
                external_id: "act_1".to_owned(),
                ad_account_id,
                currency: Some("USD".to_owned()),
                timezone: chrono_tz::Asia::Ho_Chi_Minh,
            },
            rows,
            warnings: Vec::new(),
            fx_provisional: false,
        }
    }

    fn sink(store: &Arc<RecordingStore>, next: &Arc<CountingSink>) -> StructureSink {
        StructureSink::new(store.clone(), next.clone())
    }

    #[tokio::test]
    async fn structure_is_stored_for_the_batch_ad_account_before_the_next_sink_runs() {
        let (store, next) = (Arc::new(RecordingStore::default()), Arc::new(CountingSink::default()));
        let account = Uuid::from_u128(7);
        sink(&store, &next).write(&batch(Some(account), true)).await.unwrap();
        assert_eq!(*store.applied.lock().unwrap(), vec![(account, 1)]);
        assert_eq!(*next.batches.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn a_batch_without_structure_goes_straight_to_the_next_sink() {
        let (store, next) = (Arc::new(RecordingStore::default()), Arc::new(CountingSink::default()));
        sink(&store, &next).write(&batch(None, false)).await.unwrap();
        assert!(store.applied.lock().unwrap().is_empty());
        assert_eq!(*next.batches.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn structure_for_an_account_without_an_id_is_rejected_and_nothing_goes_on() {
        let (store, next) = (Arc::new(RecordingStore::default()), Arc::new(CountingSink::default()));
        let result = sink(&store, &next).write(&batch(None, true)).await;
        assert!(matches!(result, Err(SinkError::Rejected(_))), "{result:?}");
        assert_eq!(*next.batches.lock().unwrap(), 0);
    }

    #[tokio::test]
    async fn a_store_failure_stops_the_batch_and_keeps_its_kind() {
        let (store, next) = (Arc::new(RecordingStore::default()), Arc::new(CountingSink::default()));
        *store.fail.lock().unwrap() = Some(SinkError::Transient("db down".to_owned()));
        let result = sink(&store, &next).write(&batch(Some(Uuid::from_u128(1)), true)).await;
        assert_eq!(result, Err(SinkError::Transient("db down".to_owned())));
        assert_eq!(*next.batches.lock().unwrap(), 0);
    }
}
