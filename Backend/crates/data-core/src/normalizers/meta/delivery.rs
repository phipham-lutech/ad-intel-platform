use serde_json::Value;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::{SourceDeliveryRow, SourceRow, SourceTime};
use crate::normalizers::read::{Row, parse_hour, rows};

const WHAT: &str = "meta delivery row";

const INSTALL_ACTION: &str = "mobile_app_install";
// 3-second video plays. Graph v26 rejects the video_3_sec_watched_actions field, the count is this action instead.
const HOOK_VIEW_ACTION: &str = "video_view";
const LEGACY_HOOK_VIEW_FIELD: &str = "video_3_sec_watched_actions";
const CLICK_WINDOW: &str = "7d_click";
const VIEW_WINDOW: &str = "1d_view";
const HOUR_LABEL: &str = "hourly_stats_aggregated_by_advertiser_time_zone";

// UNVERIFIED(SPK-003): the hour label and the install windows follow the golden fixture shape, not a real response
// Meta ad-level insights with the hourly breakdown. Atomic counts only, never a ratio the API computed (spec 7.1).
// Spend stays in the account currency of the row, else the currency of the Ad Account the payload belongs to (Meta
// bills one currency per ad account); the hour label is the Ad Account's own clock.
pub(super) fn delivery_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    rows(input.payload, &super::PAGE, "insights")?
        .into_iter()
        .enumerate()
        .map(|(index, value)| {
            let row = Row::new(value, index, WHAT)?;
            if is_unplaced_install(&row)? {
                return Ok(None);
            }
            read_row(&row, input.account.currency.as_deref()).map(|row| Some(SourceRow::Delivery(row)))
        })
        .filter_map(Result::transpose)
        .collect()
}

// Meta labels installs it cannot place in an hour "unknown", on a row without delivery (seen on live payloads). Such a
// row has no hour to be stored under and is left out; one that carries delivery still fails on its hour label.
fn is_unplaced_install(row: &Row<'_>) -> Result<bool, NormalizeError> {
    if row.opt_text(&[HOUR_LABEL])?.as_deref() != Some("unknown") || !row.decimal(&["spend"])?.is_zero() {
        return Ok(false);
    }
    for count in ["impressions", "inline_link_clicks", "clicks"] {
        if row.opt_count(&[count])?.unwrap_or(0) != 0 {
            return Ok(false);
        }
    }
    Ok(true)
}

pub(super) fn read_row(row: &Row<'_>, account_currency: Option<&str>) -> Result<SourceDeliveryRow, NormalizeError> {
    let date = row.date(&["date_start"])?;
    let time = match row.opt_text(&[HOUR_LABEL])? {
        Some(label) => SourceTime::Hour {
            date,
            hour: parse_hour(&label)
                .ok_or_else(|| row.error(format!("has hour label {label:?}, expected HH:MM:SS - HH:MM:SS")))?,
        },
        None => SourceTime::Day { date },
    };
    let (click_through_installs, view_through_installs) = install_split(row)?;
    let spend = row.decimal(&["spend"])?;
    // Meta leaves zero metrics out of a row it keeps only for actions attributed to an hour without delivery (seen on
    // live payloads). Without spend no impression was bought, so an absent count is 0; with spend it is an error.
    let impressions = match row.opt_count(&["impressions"])? {
        Some(count) => count,
        None if spend.is_zero() => 0,
        None => return Err(row.error("has spend but no impressions")),
    };
    Ok(SourceDeliveryRow {
        time,
        ad_external_id: row.text(&["ad_id"])?,
        campaign_external_id: row.text(&["campaign_id"])?,
        os: None,
        spend,
        currency: row
            .opt_text(&["account_currency"])?
            .or_else(|| account_currency.map(str::to_owned)),
        impressions,
        // UNVERIFIED(SPK-003): Meta leaves a click field out when it is zero; an absent one is read as 0
        link_clicks: row.opt_count(&["inline_link_clicks"])?.unwrap_or(0),
        all_clicks: row.opt_count(&["clicks"])?.unwrap_or(0),
        click_through_installs,
        view_through_installs,
        hook_views: hook_views(row)?,
        video_plays: first_value(row, "video_play_actions")?,
    })
}

// Click-through and View-through installs are the two attribution windows of the install action. Meta leaves an action
// out when it has no events, so a row without the install action has zero installs, and a window the action does not
// list has none. An install action with no window at all was not asked to split: both stay unreported (NULL). When the
// windows were not requested, one batch mixes 0/0 (rows without installs) and NULL/NULL (rows with installs).
// UNVERIFIED(SPK-003): the windows are 7d_click and 1d_view, an absent install action means 0, mixed 0 and NULL
fn install_split(row: &Row<'_>) -> Result<(Option<i64>, Option<i64>), NormalizeError> {
    let Some(actions) = row.get(&["actions"]) else {
        return Ok((Some(0), Some(0)));
    };
    let list = actions
        .as_array()
        .ok_or_else(|| row.error("has actions that are not a list"))?;
    let Some(install) = list
        .iter()
        .find(|action| action.get("action_type").and_then(Value::as_str) == Some(INSTALL_ACTION))
    else {
        return Ok((Some(0), Some(0)));
    };
    let window = |name: &str| install.get(name).map(|value| row.count_of(value, name)).transpose();
    match (window(CLICK_WINDOW)?, window(VIEW_WINDOW)?) {
        (None, None) => Ok((None, None)),
        (click, view) => Ok((Some(click.unwrap_or(0)), Some(view.unwrap_or(0)))),
    }
}

// A payload stored before Graph dropped the 3-second field keeps reading it; a newer one has the video_view action. An ad
// without video has neither, so its Hook Views stay unreported (NULL).
fn hook_views(row: &Row<'_>) -> Result<Option<i64>, NormalizeError> {
    if row.get(&[LEGACY_HOOK_VIEW_FIELD]).is_some() {
        return first_value(row, LEGACY_HOOK_VIEW_FIELD);
    }
    let Some(actions) = row.get(&["actions"]) else {
        return Ok(None);
    };
    let list = actions
        .as_array()
        .ok_or_else(|| row.error("has actions that are not a list"))?;
    list.iter()
        .find(|action| action.get("action_type").and_then(Value::as_str) == Some(HOOK_VIEW_ACTION))
        .and_then(|action| action.get("value"))
        .map(|value| row.count_of(value, HOOK_VIEW_ACTION))
        .transpose()
}

// Video metrics come as a list of one action with the count in `value`; a payload without the list has no video.
fn first_value(row: &Row<'_>, field: &str) -> Result<Option<i64>, NormalizeError> {
    let Some(list) = row.get(&[field]) else {
        return Ok(None);
    };
    let first = list
        .as_array()
        .ok_or_else(|| row.error(format!("has {field} that is not a list")))?
        .first();
    first
        .and_then(|item| item.get("value"))
        .map(|value| row.count_of(value, field))
        .transpose()
}
