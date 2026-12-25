use crate::ingest::country::country_code;
use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::{SourceCountryDeliveryRow, SourceRow, unallocated_ad_id};
use crate::normalizers::read::{Row, rows};

use super::delivery::read_row_of;

const WHAT: &str = "tiktok delivery country row";

// The campaign-level daily report with the country dimension. That level holds the whole Spend of the day, also what
// TikTok gives to no ad, so each row goes to the unallocated ad of its Campaign. TikTok sends "None" for a country it
// does not know.
pub(super) fn country_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    rows(input.payload, &super::PAGE, "report")?
        .into_iter()
        .enumerate()
        .map(|(index, value)| {
            let row = Row::new(value, index, WHAT)?;
            let campaign = row.text(&["dimensions.campaign_id"])?;
            let delivery = read_row_of(&row, unallocated_ad_id(&campaign), input.account.currency.as_deref())?;
            let country = row.opt_text(&["dimensions.country_code"])?;
            Ok(SourceRow::CountryDelivery(SourceCountryDeliveryRow {
                country_code: country_code(country.as_deref()),
                delivery,
            }))
        })
        .collect()
}
