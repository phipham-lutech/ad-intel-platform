use async_trait::async_trait;
use chrono::NaiveDate;
use rust_decimal::Decimal;
use sqlx::PgPool;

use super::error::Transient;

pub const USD: &str = "USD";

// Original Currency units per 1 USD for one Reporting Date. `provisional` is true when no rate exists for the date
// itself and the latest earlier one stands in (Provisional FX, FR-ING-05); `rate_date` says which day it came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FxQuote {
    pub rate: Decimal,
    pub provisional: bool,
    pub rate_date: NaiveDate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DatedRate {
    pub rate_date: NaiveDate,
    pub rate: Decimal,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FxFailure {
    // No rate on or before the date: nothing to fall back to, retry after the FX job has run.
    NoRate { currency: String, date: NaiveDate },
    Lookup(Transient),
}

#[async_trait]
pub trait FxRates: Send + Sync {
    // The newest rate dated on or before `date`; an admin override beats the provider row of the same day.
    async fn latest_on_or_before(&self, currency: &str, date: NaiveDate) -> Result<Option<DatedRate>, Transient>;
}

pub async fn quote(rates: &dyn FxRates, currency: &str, date: NaiveDate) -> Result<FxQuote, FxFailure> {
    if currency == USD {
        return Ok(FxQuote {
            rate: Decimal::ONE,
            provisional: false,
            rate_date: date,
        });
    }
    match rates
        .latest_on_or_before(currency, date)
        .await
        .map_err(FxFailure::Lookup)?
    {
        Some(found) if found.rate <= Decimal::ZERO => Err(FxFailure::Lookup(Transient::new(
            "fx_lookup",
            format!("FX Rate of {currency} on {} is not positive", found.rate_date),
        ))),
        Some(found) => Ok(FxQuote {
            rate: found.rate,
            provisional: found.rate_date != date,
            rate_date: found.rate_date,
        }),
        None => Err(FxFailure::NoRate {
            currency: currency.to_owned(),
            date,
        }),
    }
}

pub struct PgFxRates {
    pool: PgPool,
}

impl PgFxRates {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

// The migration stores USD as source_currency and the Original Currency as target_currency (rate = units of the
// Original Currency per 1 USD); events.v1 and the golden fixtures label the same number the other way round. Both
// orientations carry the same meaning, so both are read and the documented one wins a tie.
#[async_trait]
impl FxRates for PgFxRates {
    async fn latest_on_or_before(&self, currency: &str, date: NaiveDate) -> Result<Option<DatedRate>, Transient> {
        let row: Option<(NaiveDate, Decimal)> = sqlx::query_as(
            "SELECT rate_date, rate FROM fx_daily_rates \
             WHERE ((source_currency = 'USD' AND target_currency = $1) \
                OR (source_currency = $1 AND target_currency = 'USD')) \
             AND rate_date <= $2 \
             ORDER BY rate_date DESC, is_override DESC, (source_currency = 'USD') DESC \
             LIMIT 1",
        )
        .bind(currency)
        .bind(date)
        .fetch_optional(&self.pool)
        .await
        .map_err(|err| Transient::new("fx_lookup", err.to_string()))?;
        Ok(row.map(|(rate_date, rate)| DatedRate { rate_date, rate }))
    }
}
