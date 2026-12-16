use serde_json::Value;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::SourceRow;
use crate::ingest::structure::{MediaKind, PlatformApp, SourceAd, SourceCampaign, SourceMedia, StructureBuilder};
use crate::normalizers::read::{Row, rows};

const CAMPAIGN: &str = "tiktok campaign";
const AD: &str = "tiktok ad";

// The payload holds the two lists a TikTok puller reads under `campaigns` and `ads`, each the `list` of a response, a
// list of such pages, or a bare list. A Campaign names its App in `app_id`; an Ad names its Campaign and carries the
// `video_id`, or the first of its `image_ids`, that is its Platform Media.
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

// The App is the platform's `app_id` only: TikTok gives no store link or package here, so a Campaign maps itself only
// when that id is also the Store ID of a known App, else an admin assigns it (spec 7.5b).
fn read_campaign(row: &Row<'_>) -> Result<SourceCampaign, NormalizeError> {
    let external_id = row.text(&["campaign_id"])?;
    Ok(SourceCampaign {
        name: row.opt_text(&["campaign_name"])?.unwrap_or_else(|| external_id.clone()),
        status: row
            .opt_text(&["operation_status", "secondary_status"])?
            .unwrap_or_default(),
        attribution_window: None,
        app: row
            .opt_text(&["app_id"])?
            .filter(|app_id| !app_id.is_empty())
            .map(|platform_app_id| PlatformApp {
                platform_app_id,
                store_id: None,
                os: None,
            }),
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
