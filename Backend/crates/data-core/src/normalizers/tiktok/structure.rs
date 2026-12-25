use serde_json::Value;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::SourceRow;
use crate::ingest::structure::{MediaKind, PlatformApp, SourceAd, SourceCampaign, SourceMedia, StructureBuilder};
use crate::normalizers::read::{Row, rows};
use crate::normalizers::store_link::store_app;

const CAMPAIGN: &str = "tiktok campaign";
const AD: &str = "tiktok ad";
const AD_GROUP_APP: &str = "tiktok ad group app";

// The lists read here are `campaigns` and `ads`, each the `list` of a response, a list of such pages, or a bare list.
// They hold the Smart+ objects too. An Ad names its Campaign and carries the `video_id`, or the first of its
// `image_ids`, that is its Platform Media.
// UNVERIFIED(SPK-003): field names follow the TikTok Business API reference, not a recorded response
pub(super) fn structure_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    let mut builder = StructureBuilder::new();
    for (index, value) in list(input.payload, "campaigns")?.into_iter().enumerate() {
        builder.campaign(read_campaign(&Row::new(value, index, CAMPAIGN)?)?);
    }
    for (index, value) in list(input.payload, "ads")?.into_iter().enumerate() {
        let row = Row::new(value, index, AD)?;
        let external_id = row.text(&["ad_id"])?;
        let media = read_media(&row)?;
        builder.ad(SourceAd {
            campaign_external_id: row.text(&["campaign_id"])?,
            name: row.opt_text(&["ad_name"])?.unwrap_or_else(|| external_id.clone()),
            status: row
                .opt_text(&["operation_status", "secondary_status"])?
                .unwrap_or_default(),
            media_ref: media.as_ref().map(|media| media.external_ref.clone()),
            preview_url: None,
            external_id,
        });
        if let Some(media) = media {
            builder.media(media);
        }
    }
    let structure = builder.finish();
    Ok(if structure.is_empty() {
        Vec::new()
    } else {
        vec![SourceRow::Structure(structure)]
    })
}

fn list<'a>(payload: &'a Value, key: &str) -> Result<Vec<&'a Value>, NormalizeError> {
    match payload.get(key) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(section) => rows(section, &super::PAGE, key),
    }
}

// The App of a Campaign is the one its ad groups promote. The puller puts what they name on the Campaign row as
// `ad_group_apps`, because a large account arrives in parts and its ad groups may be in another one. The store link
// there names the App; TikTok's own `app_id` never does. Ad groups that promote different Apps leave the Campaign
// without one, for an admin to assign (spec 7.5b): its Spend cannot be told apart.
fn read_app(row: &Row<'_>) -> Result<Option<PlatformApp>, NormalizeError> {
    let named = row.get(&["ad_group_apps"]).and_then(Value::as_array);
    let mut linked: Vec<PlatformApp> = Vec::new();
    let mut linked_ids = Vec::new();
    let mut bare_ids = Vec::new();
    for (index, value) in named.into_iter().flatten().enumerate() {
        let entry = Row::new(value, index, AD_GROUP_APP)?;
        let platform_app_id = entry.opt_text(&["app_id"])?.unwrap_or_default();
        let (store_id, os) = entry
            .opt_text(&["app_download_url"])?
            .map_or((None, None), |url| store_app(&url));
        if store_id.is_none() {
            bare_ids.push(platform_app_id);
            continue;
        }
        linked_ids.push(platform_app_id.clone());
        if !linked.iter().any(|app| app.store_id == store_id && app.os == os) {
            linked.push(PlatformApp {
                platform_app_id,
                store_id,
                os,
            });
        }
    }
    bare_ids.retain(|id| !id.is_empty() && !linked_ids.contains(id));
    bare_ids.sort();
    bare_ids.dedup();
    if linked.is_empty() && bare_ids.is_empty() {
        bare_ids.extend(row.opt_text(&["app_id"])?.filter(|app_id| !app_id.is_empty()));
    }
    linked.extend(bare_ids.into_iter().map(|platform_app_id| PlatformApp {
        platform_app_id,
        store_id: None,
        os: None,
    }));
    Ok(if linked.len() == 1 { linked.pop() } else { None })
}

fn read_campaign(row: &Row<'_>) -> Result<SourceCampaign, NormalizeError> {
    let external_id = row.text(&["campaign_id"])?;
    Ok(SourceCampaign {
        name: row.opt_text(&["campaign_name"])?.unwrap_or_else(|| external_id.clone()),
        status: row
            .opt_text(&["operation_status", "secondary_status"])?
            .unwrap_or_default(),
        attribution_window: None,
        app: read_app(row)?,
        external_id,
    })
}

fn read_media(row: &Row<'_>) -> Result<Option<SourceMedia>, NormalizeError> {
    let thumbnail_url = row.opt_text(&["thumbnail_url", "video_cover_url"])?;
    if let Some(external_ref) = row.opt_text(&["video_id"])?.filter(|reference| !reference.is_empty()) {
        return Ok(Some(SourceMedia {
            external_ref,
            kind: MediaKind::Video,
            thumbnail_url,
        }));
    }
    let first_image = row
        .get(&["image_ids"])
        .and_then(Value::as_array)
        .and_then(|images| images.first())
        .and_then(Value::as_str)
        .filter(|reference| !reference.is_empty());
    Ok(first_image.map(|external_ref| SourceMedia {
        external_ref: external_ref.to_owned(),
        kind: MediaKind::Image,
        thumbnail_url,
    }))
}
