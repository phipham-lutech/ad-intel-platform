use std::collections::HashMap;

use chrono::NaiveDate;

use crate::ingest::country::country_code;
use crate::ingest::normalizer::{NormalizeError, NormalizeInput};
use crate::ingest::rows::{SourceCountryDeliveryRow, SourceRow, SourceTime, unallocated_ad_id};
use crate::normalizers::read::{Row, rows};

use super::delivery::read_row_of;

const WHAT: &str = "google delivery country row";

// `user_location_view` rows of one day at the campaign level, the finest one Google gives a country for, so each row
// goes to the unallocated ad of its Campaign. The puller adds `countries`, the alpha-2 code of every criterion id; an
// id without a code is the unknown country. Google splits a country by whether the Campaign targeted it, and those rows
// add up.
pub(super) fn country_rows(input: &NormalizeInput<'_>) -> Result<Vec<SourceRow>, NormalizeError> {
    let countries = input.payload.get("countries");
    let mut seen: HashMap<(String, String, NaiveDate), usize> = HashMap::new();
    let mut merged: Vec<SourceCountryDeliveryRow> = Vec::new();
    for (index, value) in rows(input.payload, &super::PAGE, "search")?.into_iter().enumerate() {
        let row = Row::new(value, index, WHAT)?;
        let campaign = row.text(&["campaign.id"])?;
        let delivery = read_row_of(&row, unallocated_ad_id(&campaign), input.account.currency.as_deref())?;
        let criterion = row.opt_text(&["userLocationView.countryCriterionId"])?;
        let code = criterion.and_then(|id| countries?.get(id)?.as_str());
        let country_code = country_code(code);
        if let SourceTime::Day { date } = delivery.time {
            let key = (campaign, country_code.clone(), date);
            if let Some(&first) = seen.get(&key) {
                let total = &mut merged[first].delivery;
                total.spend += delivery.spend;
                total.impressions += delivery.impressions;
                total.link_clicks += delivery.link_clicks;
                total.all_clicks += delivery.all_clicks;
                continue;
            }
            seen.insert(key, merged.len());
        }
        merged.push(SourceCountryDeliveryRow { country_code, delivery });
    }
    Ok(merged.into_iter().map(SourceRow::CountryDelivery).collect())
}
