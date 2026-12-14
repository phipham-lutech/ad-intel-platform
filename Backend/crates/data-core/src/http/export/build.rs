use std::collections::BTreeMap;

use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use chrono_tz::Asia::Ho_Chi_Minh;
use rust_decimal::{Decimal, RoundingStrategy};
use serde::Serialize;

use super::error::ExportError;
use super::params::{Currency, ExportParams, TIMEZONE};
use super::store::{SpendRead, SpendRow};

const MONEY_SCALE: u32 = 4;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct CostRow {
    pub date: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hour: Option<i16>,
    pub platform: String,
    pub spend: String,
    pub fx_rate: String,
    pub fx_provisional: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct CostExport {
    pub app_id: String,
    pub os: String,
    pub granularity: String,
    pub timezone: &'static str,
    pub currency: String,
    pub total: String,
    pub rows: Vec<CostRow>,
    pub data_as_of: String,
    pub pending_hours: i64,
}

pub fn money(value: Decimal) -> String {
    let mut rounded = value.round_dp_with_strategy(MONEY_SCALE, RoundingStrategy::MidpointAwayFromZero);
    rounded.rescale(MONEY_SCALE);
    rounded.to_string()
}

fn rounded(value: Decimal) -> Decimal {
    value.round_dp_with_strategy(MONEY_SCALE, RoundingStrategy::MidpointAwayFromZero)
}

struct Merged {
    spend: Decimal,
    fx_rate: Decimal,
    fx_provisional: bool,
}

// What the Cost Consumer sees as the rate of a day: the official rate of that day, else the nearest earlier one,
// which also marks the day provisional.
fn rate_of(rates: &BTreeMap<NaiveDate, Decimal>, date: NaiveDate) -> Result<(Decimal, bool), ExportError> {
    if let Some(rate) = rates.get(&date) {
        return Ok((*rate, false));
    }
    rates
        .range(..date)
        .next_back()
        .map(|(_, rate)| (*rate, true))
        .ok_or(ExportError::FxRateUnavailable)
}

fn convert(
    row: &SpendRow,
    currency: Currency,
    rates: &BTreeMap<NaiveDate, Decimal>,
) -> Result<(Decimal, Decimal, bool), ExportError> {
    match currency {
        Currency::Usd => Ok((rounded(row.spend_usd), Decimal::ONE, row.fx_provisional)),
        Currency::Vnd => {
            let (rate, provisional) = rate_of(rates, row.date)?;
            let spend = row
                .spend_usd
                .checked_mul(rate)
                .ok_or_else(|| ExportError::internal("spend overflows the money range"))?;
            Ok((rounded(spend), rate, row.fx_provisional || provisional))
        }
    }
}

// Each OS row is converted and rounded on its own and the OS rows of one key are then added, so os=all is exactly
// the sum of os=android and os=ios, and the total is exactly the sum of the rows shown.
pub fn assemble(
    params: &ExportParams,
    read: &SpendRead,
    rates: &BTreeMap<NaiveDate, Decimal>,
    pending_hours: i64,
    now: DateTime<Utc>,
) -> Result<CostExport, ExportError> {
    let mut merged: BTreeMap<(NaiveDate, Option<i16>, String), Merged> = BTreeMap::new();
    for row in &read.rows {
        let (spend, fx_rate, fx_provisional) = convert(row, params.currency, rates)?;
        let entry = merged
            .entry((row.date, row.hour, row.platform.clone()))
            .or_insert(Merged {
                spend: Decimal::ZERO,
                fx_rate,
                fx_provisional: false,
            });
        entry.spend += spend;
        entry.fx_provisional |= fx_provisional;
    }
    let total: Decimal = merged.values().map(|row| row.spend).sum();
    let rows = merged
        .into_iter()
        .map(|((date, hour, platform), row)| CostRow {
            date: date.to_string(),
            hour,
            platform,
            spend: money(row.spend),
            fx_rate: money(row.fx_rate),
            fx_provisional: row.fx_provisional,
        })
        .collect();
    let as_of = read.updated_at.unwrap_or(now).with_timezone(&Ho_Chi_Minh);
    Ok(CostExport {
        app_id: params.app_id.clone(),
        os: params.os.as_str().to_owned(),
        granularity: params.granularity.as_str().to_owned(),
        timezone: TIMEZONE,
        currency: params.currency.as_str().to_owned(),
        total: money(total),
        rows,
        data_as_of: as_of.to_rfc3339_opts(SecondsFormat::Secs, false),
        pending_hours,
    })
}

#[cfg(test)]
mod tests {
    use std::str::FromStr;

    use super::*;
    use crate::http::export::params::{Granularity, OsFilter};

    fn dec(text: &str) -> Decimal {
        Decimal::from_str(text).unwrap()
    }

    fn day(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn row(date: &str, _os: &str, platform: &str, usd: &str) -> SpendRow {
        SpendRow {
            date: day(date),
            hour: None,
            platform: platform.to_owned(),
            spend_usd: dec(usd),
            fx_provisional: false,
        }
    }

    fn params(currency: Currency) -> ExportParams {
        ExportParams {
            app_id: "com.x".to_owned(),
            os: OsFilter::All,
            granularity: Granularity::Daily,
            from: day("2026-12-01"),
            to: day("2026-12-03"),
            currency,
        }
    }

    fn read(rows: Vec<SpendRow>) -> SpendRead {
        SpendRead { rows, updated_at: None }
    }

    #[test]
    fn money_is_a_four_digit_decimal_string() {
        assert_eq!(money(dec("12.34")), "12.3400");
        assert_eq!(money(dec("0.00005")), "0.0001");
        assert_eq!(money(dec("25420")), "25420.0000");
    }

    #[test]
    fn os_rows_of_one_key_add_up_and_total_matches_rows() {
        let spend = read(vec![
            row("2026-12-01", "android", "meta", "0.000050"),
            row("2026-12-01", "ios", "meta", "0.000050"),
            row("2026-12-03", "ios", "google", "10"),
        ]);
        let export = assemble(&params(Currency::Usd), &spend, &BTreeMap::new(), 0, Utc::now()).unwrap();
        assert_eq!(export.rows.len(), 2);
        assert_eq!(export.rows[0].spend, "0.0002");
        assert_eq!(export.total, "10.0002");
    }

    #[test]
    fn vnd_uses_each_day_rate_and_flags_a_borrowed_one() {
        let rates = BTreeMap::from([(day("2026-12-01"), dec("25000")), (day("2026-12-02"), dec("26000"))]);
        let spend = read(vec![
            row("2026-12-01", "android", "meta", "1"),
            row("2026-12-02", "android", "meta", "1"),
            row("2026-12-03", "android", "meta", "1"),
        ]);
        let export = assemble(&params(Currency::Vnd), &spend, &rates, 0, Utc::now()).unwrap();
        let shown: Vec<_> = export
            .rows
            .iter()
            .map(|r| (r.spend.as_str(), r.fx_provisional))
            .collect();
        assert_eq!(
            shown,
            vec![("25000.0000", false), ("26000.0000", false), ("26000.0000", true)]
        );
        assert_eq!(export.total, "77000.0000");
    }

    #[test]
    fn vnd_without_any_rate_fails() {
        let spend = read(vec![row("2026-12-01", "android", "meta", "1")]);
        let result = assemble(&params(Currency::Vnd), &spend, &BTreeMap::new(), 0, Utc::now());
        assert!(matches!(result, Err(ExportError::FxRateUnavailable)));
    }

    #[test]
    fn no_spend_gives_no_rows_and_a_zero_total() {
        let export = assemble(&params(Currency::Usd), &read(vec![]), &BTreeMap::new(), 3, Utc::now()).unwrap();
        assert!(export.rows.is_empty());
        assert_eq!(export.total, "0.0000");
        assert_eq!(export.pending_hours, 3);
    }

    #[test]
    fn daily_rows_omit_the_hour_and_hourly_rows_keep_it() {
        let mut hourly = row("2026-12-01", "android", "meta", "1");
        hourly.hour = Some(13);
        let with_hour = assemble(
            &params(Currency::Usd),
            &read(vec![hourly]),
            &BTreeMap::new(),
            0,
            Utc::now(),
        )
        .unwrap();
        assert_eq!(serde_json::to_value(&with_hour.rows[0]).unwrap()["hour"], 13);
        let without = assemble(
            &params(Currency::Usd),
            &read(vec![row("2026-12-01", "android", "meta", "1")]),
            &BTreeMap::new(),
            0,
            Utc::now(),
        )
        .unwrap();
        assert!(serde_json::to_value(&without.rows[0]).unwrap().get("hour").is_none());
    }
}
