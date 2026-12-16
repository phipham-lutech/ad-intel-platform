use std::collections::HashMap;

use serde_json::Value;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::{Os, SourceRow};
use crate::ingest::structure::{MediaKind, PlatformApp, SourceAd, SourceCampaign, SourceMedia, StructureBuilder};
use crate::normalizers::read::{Row, rows};

const CAMPAIGN: &str = "meta campaign";
const AD_SET: &str = "meta ad set";
const AD: &str = "meta ad";
const PLAY_STORE: &str = "play.google.com";
const APP_STORE_HOSTS: [&str; 2] = ["apps.apple.com", "itunes.apple.com"];

// The payload holds the lists a Meta puller reads from the Graph API under `campaigns`, `adsets` and `ads`, each a
// page, a list of pages or a bare list. A Campaign names its App in `promoted_object`, or, as an app promotion Campaign
// (OUTCOME_APP_PROMOTION) does in a recorded v26 response, leaves it to the `promoted_object` of its ad sets. An Ad
// names its Campaign and carries the creative whose video id or image hash is the Platform Media.
pub(super) fn structure_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    let ad_set_apps = ad_set_apps(input.payload)?;
    let mut builder = StructureBuilder::new();
    for (index, value) in list(input.payload, "campaigns")?.into_iter().enumerate() {
        let mut campaign = read_campaign(&Row::new(value, index, CAMPAIGN)?)?;
        if campaign.app.is_none() {
            campaign.app = ad_set_apps.get(&campaign.external_id).cloned();
        }
        builder.campaign(campaign);
    }
    for (index, value) in list(input.payload, "ads")?.into_iter().enumerate() {
        let row = Row::new(value, index, AD)?;
        let (ad, media) = read_ad(&row)?;
        builder.ad(ad);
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

// The App of each Campaign as its first ad set with an application id names it.
fn ad_set_apps(payload: &Value) -> Result<HashMap<String, PlatformApp>, NormalizeError> {
    let mut apps = HashMap::new();
    for (index, value) in list(payload, "adsets")?.into_iter().enumerate() {
        let row = Row::new(value, index, AD_SET)?;
        if let Some(app) = promoted_app(&row)? {
            apps.entry(row.text(&["campaign_id"])?).or_insert(app);
        }
    }
    Ok(apps)
}

fn list<'a>(payload: &'a Value, key: &str) -> Result<Vec<&'a Value>, NormalizeError> {
    match payload.get(key) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(section) => rows(section, &super::PAGE, key),
    }
}

fn read_campaign(row: &Row<'_>) -> Result<SourceCampaign, NormalizeError> {
    let external_id = row.text(&["id"])?;
    Ok(SourceCampaign {
        name: row.opt_text(&["name"])?.unwrap_or_else(|| external_id.clone()),
        status: row.opt_text(&["effective_status", "status"])?.unwrap_or_default(),
        attribution_window: attribution_window(row),
        app: promoted_app(row)?,
        external_id,
    })
}

// "7d_click,1d_view" from `attribution_spec`, the notation the delivery install windows use.
// UNVERIFIED(SPK-003): the attribution spec sits on the Campaign object
fn attribution_window(row: &Row<'_>) -> Option<String> {
    let windows: Vec<String> = row
        .get(&["attribution_spec"])?
        .as_array()?
        .iter()
        .filter_map(|entry| {
            let days = entry.get("window_days")?.as_u64()?;
            match entry.get("event_type")?.as_str()? {
                "CLICK_THROUGH" => Some(format!("{days}d_click")),
                "VIEW_THROUGH" => Some(format!("{days}d_view")),
                _ => None,
            }
        })
        .collect();
    (!windows.is_empty()).then(|| windows.join(","))
}

// UNVERIFIED(SPK-003): promoted_object.application_id is a Meta app id; only the store link reveals the package
fn promoted_app(row: &Row<'_>) -> Result<Option<PlatformApp>, NormalizeError> {
    let Some(platform_app_id) = row.opt_text(&["promoted_object.application_id"])? else {
        return Ok(None);
    };
    let (store_id, os) = row
        .opt_text(&["promoted_object.object_store_url"])?
        .map_or((None, None), |url| store_app(&url));
    Ok(Some(PlatformApp {
        platform_app_id,
        store_id,
        os,
    }))
}

// The Store ID and OS a store link names: the package of a Google Play link (`details?id=`), the number of an App Store
// link (`/app/<name>/id6450000001`).
fn store_app(url: &str) -> (Option<String>, Option<Os>) {
    let without_scheme = url.split_once("://").map_or(url, |parts| parts.1);
    let (host_and_path, query) = without_scheme.split_once('?').unwrap_or((without_scheme, ""));
    let host = host_and_path.split('/').next().unwrap_or_default().to_ascii_lowercase();
    if host == PLAY_STORE {
        let package = query
            .split('&')
            .find_map(|pair| pair.strip_prefix("id="))
            .filter(|package| !package.is_empty())
            .map(str::to_owned);
        return (package, Some(Os::Android));
    }
    if APP_STORE_HOSTS.contains(&host.as_str()) {
        let number = host_and_path
            .rsplit('/')
            .find_map(|segment| segment.strip_prefix("id"))
            .filter(|digits| !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_digit()))
            .map(str::to_owned);
        return (number, Some(Os::Ios));
    }
    (None, None)
}

fn read_ad(row: &Row<'_>) -> Result<(SourceAd, Option<SourceMedia>), NormalizeError> {
    let external_id = row.text(&["id"])?;
    let media = read_media(row)?;
    let ad = SourceAd {
        campaign_external_id: row.text(&["campaign_id", "campaign.id"])?,
        name: row.opt_text(&["name"])?.unwrap_or_else(|| external_id.clone()),
        status: row.opt_text(&["effective_status", "status"])?.unwrap_or_default(),
        media_ref: media.as_ref().map(|media| media.external_ref.clone()),
        preview_url: row
            .opt_text(&["preview_shareable_link"])?
            .filter(|link| !link.is_empty()),
        external_id,
    };
    Ok((ad, media))
}

// The creative's video id, else its image hash, else its playable asset: the first one present is the Platform Media of
// the Ad. The thumbnail is the creative's own preview URL.
fn read_media(row: &Row<'_>) -> Result<Option<SourceMedia>, NormalizeError> {
    let candidates: [(MediaKind, &[&str]); 3] = [
        (
            MediaKind::Video,
            &["creative.video_id", "creative.object_story_spec.video_data.video_id"],
        ),
        (
            MediaKind::Image,
            &["creative.image_hash", "creative.object_story_spec.link_data.image_hash"],
        ),
        (MediaKind::Playable, &["creative.playable_asset_id"]),
    ];
    for (kind, paths) in candidates {
        if let Some(external_ref) = row.opt_text(paths)?.filter(|reference| !reference.is_empty()) {
            return Ok(Some(SourceMedia {
                external_ref,
                kind,
                thumbnail_url: row.opt_text(&["creative.thumbnail_url", "creative.image_url"])?,
            }));
        }
    }
    Ok(None)
}
