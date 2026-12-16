use crate::ingest::country::country_code;
use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::{SourceCountryDeliveryRow, SourceRow};
use crate::normalizers::read::{Row, rows};

use super::delivery::read_row;

const WHAT: &str = "meta delivery country row";

// UNVERIFIED(SPK-003): the breakdown value is the alpha-2 code under `country`, "unknown" when Meta cannot tell
const COUNTRY_FIELD: &str = "country";

// Meta ad-level insights with the country breakdown and one row per day: the delivery fields read exactly as the
// hourly pull reads them, plus the country. A row that still carries an hour label is rejected by the validator.
pub(super) fn country_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    rows(input.payload, &super::PAGE, "insights")?
        .into_iter()
        .enumerate()
        .map(|(index, value)| {
            let row = Row::new(value, index, WHAT)?;
            let delivery = read_row(&row, input.account.currency.as_deref())?;
            let country = row.opt_text(&[COUNTRY_FIELD])?;
            Ok(SourceRow::CountryDelivery(SourceCountryDeliveryRow {
                country_code: country_code(country.as_deref()),
                delivery,
            }))
        })
        .collect()
}
