use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::{SourceDeliveryRow, SourceRow, SourceTime};
use crate::normalizers::read::{Row, parse_date, parse_date_hour, rows};

const WHAT: &str = "tiktok delivery row";

// What TikTok sends in place of an attribute of the ad (campaign id, currency) that it cannot give at the moment.
const NOT_GIVEN: &str = "0";

// TikTok ad-level integrated report with the hourly dimension. The `list` of one response, or the pages a puller
// collected, hold rows of `dimensions` (ad id and the time bucket in the advertiser's timezone) and `metrics`.
// Clicks are the link clicks and all clicks alike (spec 7.1); there is no install split in the report.
// UNVERIFIED(SPK-003): metric names follow the golden fixture shape, not a recorded response
pub(super) fn delivery_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    rows(input.payload, &super::PAGE, "report")?
        .into_iter()
        .enumerate()
        .map(|(index, value)| {
            Row::new(value, index, WHAT)
                .and_then(|row| read_row(&row, input.account.currency.as_deref()))
                .map(SourceRow::Delivery)
        })
        .collect()
}

// The currency of the row, else the one of the Ad Account the payload belongs to (TikTok bills one per advertiser).
fn read_row(row: &Row<'_>, account_currency: Option<&str>) -> Result<SourceDeliveryRow, NormalizeError> {
    read_row_of(row, row.text(&["dimensions.ad_id", "metrics.ad_id"])?, account_currency)
}

// The same fields for a row that names no ad: the caller says which ad it goes to.
pub(super) fn read_row_of(
    row: &Row<'_>,
    ad_external_id: String,
    account_currency: Option<&str>,
) -> Result<SourceDeliveryRow, NormalizeError> {
    let campaign_external_id = row.text(&["metrics.campaign_id", "dimensions.campaign_id"])?;
    // The puller leaves such ads out and keeps their Spend on the unallocated row of the real Campaign. Stored here,
    // that Spend would be counted twice, under a Campaign that does not exist.
    if campaign_external_id == NOT_GIVEN {
        return Err(row.error("has no Campaign: campaign_id is \"0\""));
    }
    let link_clicks = row.count(&["metrics.clicks"])?;
    Ok(SourceDeliveryRow {
        time: time_of(row)?,
        ad_external_id,
        campaign_external_id,
        os: None,
        spend: row.decimal(&["metrics.spend"])?,
        currency: row
            .opt_text(&["metrics.currency", "dimensions.currency"])?
            .filter(|currency| currency != NOT_GIVEN)
            .or_else(|| account_currency.map(str::to_owned)),
        impressions: row.count(&["metrics.impressions"])?,
        link_clicks,
        all_clicks: link_clicks,
        // UNVERIFIED(SPK-003): TikTok gives no Click-through and View-through install split here
        click_through_installs: None,
        view_through_installs: None,
        hook_views: row.opt_count(&["metrics.video_watched_2s"])?,
        video_plays: row.opt_count(&["metrics.video_play_actions"])?,
    })
}

// `stat_time_hour` is "YYYY-MM-DD HH:MM:SS"; a daily backfill report has `stat_time_day` instead.
fn time_of(row: &Row<'_>) -> Result<SourceTime, NormalizeError> {
    if let Some(bucket) = row.opt_text(&["dimensions.stat_time_hour"])? {
        let (date, hour) = parse_date_hour(&bucket).ok_or_else(|| {
            row.error(format!(
                "has {bucket:?} in stat_time_hour, expected YYYY-MM-DD HH:MM:SS"
            ))
        })?;
        return Ok(SourceTime::Hour { date, hour });
    }
    let day = row.text(&["dimensions.stat_time_day"])?;
    let date = day
        .get(..10)
        .and_then(parse_date)
        .ok_or_else(|| row.error(format!("has {day:?} in stat_time_day, expected YYYY-MM-DD")))?;
    Ok(SourceTime::Day { date })
}
