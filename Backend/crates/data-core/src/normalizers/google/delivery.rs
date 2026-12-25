use rust_decimal::Decimal;

use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::{SourceDeliveryRow, SourceRow, SourceTime};
use crate::normalizers::read::{Row, rows};

const WHAT: &str = "google delivery row";
const MICROS_SCALE: u32 = 6;

// UNVERIFIED(SPK-001): field names such as segments.hour and metrics.costMicros follow the golden fixture shape
// Google Ads `googleAds:search` rows at ad level with `segments.hour`. Spend is `metrics.costMicros` over 1,000,000,
// kept exact in micros (6 places); the Ad Account currency is the row's `customer.currencyCode` when the query selected
// it, else the currency of the Ad Account the payload belongs to (Google bills one currency per customer).
pub(super) fn delivery_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    rows(input.payload, &super::PAGE, "search")?
        .into_iter()
        .enumerate()
        .map(|(index, value)| {
            Row::new(value, index, WHAT)
                .and_then(|row| read_row(&row, input.account.currency.as_deref()))
                .map(SourceRow::Delivery)
        })
        .collect()
}

fn read_row(row: &Row<'_>, account_currency: Option<&str>) -> Result<SourceDeliveryRow, NormalizeError> {
    read_row_of(row, row.text(&["adGroupAd.ad.id"])?, account_currency)
}

// The same fields for a row that names no ad: the caller says which ad it goes to.
pub(super) fn read_row_of(
    row: &Row<'_>,
    ad_external_id: String,
    account_currency: Option<&str>,
) -> Result<SourceDeliveryRow, NormalizeError> {
    let date = row.date(&["segments.date"])?;
    let time = match row.opt_count(&["segments.hour"])? {
        Some(hour) => SourceTime::Hour {
            date,
            hour: u8::try_from(hour).map_err(|_| row.error(format!("has hour {hour} in segments.hour")))?,
        },
        None => SourceTime::Day { date },
    };
    let link_clicks = row.count(&["metrics.clicks"])?;
    Ok(SourceDeliveryRow {
        time,
        ad_external_id,
        campaign_external_id: row.text(&["campaign.id"])?,
        os: None,
        spend: Decimal::new(row.count(&["metrics.costMicros"])?, MICROS_SCALE),
        currency: row
            .opt_text(&["customer.currencyCode"])?
            .or_else(|| account_currency.map(str::to_owned)),
        impressions: row.count(&["metrics.impressions"])?,
        link_clicks,
        // Google reports one click metric, so all clicks are the link clicks (spec 7.1)
        all_clicks: link_clicks,
        // UNVERIFIED(SPK-001): Google gives no Click-through and View-through install split, nor video metrics, here
        click_through_installs: None,
        view_through_installs: None,
        hook_views: None,
        video_plays: None,
    })
}
