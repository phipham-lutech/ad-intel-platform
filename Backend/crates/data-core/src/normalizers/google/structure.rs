use std::collections::HashMap;

use serde_json::Value;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::{Os, SourceRow};
use crate::ingest::structure::{MediaKind, PlatformApp, SourceAd, SourceCampaign, SourceMedia, StructureBuilder};
use crate::normalizers::read::{Row, rows};

const CAMPAIGN: &str = "google campaign";
const AD: &str = "google ad";
const ASSET: &str = "google ad asset";
// UNVERIFIED(SPK-001): the app store enum values and the asset type names follow the Google Ads API reference
const GOOGLE_PLAY: &str = "GOOGLE_APP_STORE";
const APPLE_APP_STORE: &str = "APPLE_APP_STORE";

// The payload holds three `googleAds:search` result lists under `campaigns` (campaign with its app campaign setting),
// `ads` (ad_group_ad with its campaign) and `assets` (ad_group_ad_asset_view with the asset). An App campaign ad
// shows many assets; its Platform Media is the first video, else the first image, else the first playable asset.
// UNVERIFIED(SPK-001): field names follow the Google Ads API reference, not a recorded response
pub(super) fn structure_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    let mut builder = StructureBuilder::new();
    for (index, value) in list(input.payload, "campaigns")?.into_iter().enumerate() {
        builder.campaign(read_campaign(&Row::new(value, index, CAMPAIGN)?)?);
    }
    let mut media_of_ad = media_by_ad(&list(input.payload, "assets")?)?;
    for (index, value) in list(input.payload, "ads")?.into_iter().enumerate() {
        let row = Row::new(value, index, AD)?;
        let external_id = row.text(&["adGroupAd.ad.id"])?;
        let media = media_of_ad.remove(&external_id);
        builder.ad(SourceAd {
            campaign_external_id: row.text(&["campaign.id"])?,
            name: row
                .opt_text(&["adGroupAd.ad.name"])?
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| external_id.clone()),
            status: row.opt_text(&["adGroupAd.status"])?.unwrap_or_default(),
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

fn read_campaign(row: &Row<'_>) -> Result<SourceCampaign, NormalizeError> {
    let external_id = row.text(&["campaign.id"])?;
    Ok(SourceCampaign {
        name: row.opt_text(&["campaign.name"])?.unwrap_or_else(|| external_id.clone()),
        status: row.opt_text(&["campaign.status"])?.unwrap_or_default(),
        attribution_window: None,
        app: app_of(row)?,
        external_id,
    })
}

// An App campaign's `app_id` is the Play package name for the Google Play store and the numeric store id for the App
// Store, so only the Play package is a Store ID.
fn app_of(row: &Row<'_>) -> Result<Option<PlatformApp>, NormalizeError> {
    let Some(platform_app_id) = row.opt_text(&["campaign.appCampaignSetting.appId"])? else {
        return Ok(None);
    };
    let os = match row.opt_text(&["campaign.appCampaignSetting.appStore"])?.as_deref() {
        Some(GOOGLE_PLAY) => Some(Os::Android),
        Some(APPLE_APP_STORE) => Some(Os::Ios),
        _ => None,
    };
    let store_id = (os == Some(Os::Android)).then(|| platform_app_id.clone());
    Ok(Some(PlatformApp {
        platform_app_id,
        store_id,
        os,
    }))
}

fn media_by_ad(assets: &[&Value]) -> Result<HashMap<String, SourceMedia>, NormalizeError> {
    let mut best: HashMap<String, SourceMedia> = HashMap::new();
    for (index, value) in assets.iter().enumerate() {
        let row = Row::new(value, index, ASSET)?;
        let ad = row.text(&["adGroupAd.ad.id"])?;
        let Some(media) = read_asset(&row)? else {
            continue;
        };
        match best.get(&ad) {
            Some(known) if rank(known.kind) >= rank(media.kind) => {}
            _ => {
                best.insert(ad, media);
            }
        }
    }
    Ok(best)
}

fn rank(kind: MediaKind) -> u8 {
    match kind {
        MediaKind::Video => 3,
        MediaKind::Image => 2,
        MediaKind::Playable => 1,
    }
}

// Text assets (headlines, descriptions) are not media. A YouTube video has no URL in the asset, but its thumbnail
// address follows from the video id.
// UNVERIFIED(SPK-001): the YouTube thumbnail address is built from the video id, no response was checked for it
fn read_asset(row: &Row<'_>) -> Result<Option<SourceMedia>, NormalizeError> {
    let external_ref = row.text(&["asset.id"])?;
    let media = match row.text(&["asset.type"])?.as_str() {
        "YOUTUBE_VIDEO" => SourceMedia {
            thumbnail_url: row
                .opt_text(&["asset.youtubeVideoAsset.youtubeVideoId"])?
                .map(|video| format!("https://img.youtube.com/vi/{video}/hqdefault.jpg")),
            kind: MediaKind::Video,
            external_ref,
        },
        "IMAGE" => SourceMedia {
            thumbnail_url: row.opt_text(&["asset.imageAsset.fullSize.url"])?,
            kind: MediaKind::Image,
            external_ref,
        },
        "MEDIA_BUNDLE" => SourceMedia {
            thumbnail_url: None,
            kind: MediaKind::Playable,
            external_ref,
        },
        _ => return Ok(None),
    };
    Ok(Some(media))
}
