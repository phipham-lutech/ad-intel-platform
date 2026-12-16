use super::error::RowIssue;
use super::rows::{Os, SourceDeliveryRow, SourceTime};

pub mod code {
    pub const SPEND_NEGATIVE: &str = "spend_negative";
    pub const CURRENCY_MISSING: &str = "currency_missing";
    pub const CURRENCY_INVALID: &str = "currency_invalid";
    pub const OS_INVALID: &str = "os_invalid";
    pub const FIELD_MISSING: &str = "field_missing";
    pub const COUNT_NEGATIVE: &str = "count_negative";
    pub const HOUR_OUT_OF_RANGE: &str = "hour_out_of_range";
    pub const GRANULARITY_MISMATCH: &str = "granularity_mismatch";
    pub const NONEXISTENT_LOCAL_HOUR: &str = "nonexistent_local_hour";
    pub const DUPLICATE_ROW: &str = "duplicate_row";
    pub const COUNTRY_INVALID: &str = "country_invalid";
}

pub fn is_currency_code(value: &str) -> bool {
    value.len() == 3 && value.bytes().all(|byte| byte.is_ascii_uppercase())
}

// FR-ING-06: the contract checks that run before any conversion. Every problem of a row is reported, so one rejection
// lists all of them instead of the first one.
pub fn validate_delivery(index: usize, row: &SourceDeliveryRow, hourly_unavailable: bool) -> Vec<RowIssue> {
    let mut issues = Vec::new();
    if row.spend.is_sign_negative() && !row.spend.is_zero() {
        issues.push(RowIssue::new(
            index,
            "spend",
            code::SPEND_NEGATIVE,
            format!("spend {} is negative", row.spend),
        ));
    }
    match row.currency.as_deref() {
        None | Some("") => issues.push(RowIssue::new(
            index,
            "currency",
            code::CURRENCY_MISSING,
            "currency is missing",
        )),
        Some(value) if !is_currency_code(value) => {
            issues.push(RowIssue::new(
                index,
                "currency",
                code::CURRENCY_INVALID,
                format!("{value:?} is not an ISO 4217 code"),
            ));
        }
        Some(_) => {}
    }
    if let Some(os) = row.os.as_deref()
        && Os::parse(os).is_none()
    {
        issues.push(RowIssue::new(
            index,
            "os",
            code::OS_INVALID,
            format!("{os:?} is not android or ios"),
        ));
    }
    if row.ad_external_id.is_empty() {
        issues.push(RowIssue::new(
            index,
            "ad_external_id",
            code::FIELD_MISSING,
            "ad id is missing",
        ));
    }
    if row.campaign_external_id.is_empty() {
        issues.push(RowIssue::new(
            index,
            "campaign_external_id",
            code::FIELD_MISSING,
            "campaign id is missing",
        ));
    }
    let counts = [
        ("impressions", Some(row.impressions)),
        ("link_clicks", Some(row.link_clicks)),
        ("all_clicks", Some(row.all_clicks)),
        ("click_through_installs", row.click_through_installs),
        ("view_through_installs", row.view_through_installs),
        ("hook_views", row.hook_views),
        ("video_plays", row.video_plays),
    ];
    for (field, value) in counts {
        if let Some(value) = value.filter(|value| *value < 0) {
            issues.push(RowIssue::new(
                index,
                field,
                code::COUNT_NEGATIVE,
                format!("{field} {value} is negative"),
            ));
        }
    }
    match (row.time, hourly_unavailable) {
        (SourceTime::Hour { hour, .. }, false) if hour > 23 => {
            issues.push(RowIssue::new(
                index,
                "hour",
                code::HOUR_OUT_OF_RANGE,
                format!("hour {hour} is not in 0..=23"),
            ));
        }
        (SourceTime::Day { .. }, false) => issues.push(RowIssue::new(
            index,
            "hour",
            code::GRANULARITY_MISMATCH,
            "the message says hourly data but the row has no hour",
        )),
        (SourceTime::Hour { .. }, true) => issues.push(RowIssue::new(
            index,
            "hour",
            code::GRANULARITY_MISMATCH,
            "the message says hourly_unavailable but the row has an hour",
        )),
        _ => {}
    }
    issues
}
