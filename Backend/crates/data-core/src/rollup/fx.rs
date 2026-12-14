// fx.updated (FR-ING-05): the FX Rate of a Reporting Date was stored or replaced (an official rate, or an admin
// override). The fact rows of that date and currency are priced again with the stored rate, `spend_usd` and
// `fx_provisional` included, and the rollups of every row that changed follow.
//
// A rate that lands late also changes the stand-in of later days that still run on a Provisional FX rate (the stand-in
// is the latest earlier rate), so those days are priced again too. A day that already has its own official rate is
// never touched by a rate of another day.

use std::collections::BTreeSet;

use chrono::{DateTime, NaiveDate, Utc};
use contracts::events_v1::FxUpdated;
use sqlx::types::Uuid;

use super::events::parse_date;
use super::report::RollupError;
use super::{Rollup, RollupReport, aggregates, dirty};
use crate::ingest::fx::{FxFailure, PgFxRates, quote};

// spend_usd = spend_original / rate to four places, half away from zero, exactly as the normalizer prices a row.
const REPRICE: &str = "\
WITH changed AS ( \
  UPDATE fact_delivery_hourly f \
  SET fx_rate_applied = $3::numeric, fx_provisional = $4, spend_usd = round(f.spend_original / $3::numeric, 4) \
  WHERE f.reporting_date = $1 AND f.original_currency = $2 \
    AND (f.fx_rate_applied, f.fx_provisional, f.spend_usd) \
        IS DISTINCT FROM ($3::numeric, $4, round(f.spend_original / $3::numeric, 4)) \
  RETURNING f.reporting_date, f.reporting_hour, f.ad_id, f.campaign_id, f.app_id \
) \
INSERT INTO rollup_dirty_facts (reporting_date, reporting_hour, ad_id, campaign_id, app_id, prior_app_id) \
SELECT reporting_date, reporting_hour, ad_id, campaign_id, app_id, app_id FROM changed";

// Provisional fact rows written since `$1` whose price is already out of date: their Reporting Date has a rate of its
// own now, or a later stand-in. A batch priced before an fx.updated event and committed after it was handled ends up
// here; one currency is priced again from its earliest such date, which also covers the later ones.
const STALE: &str = "\
SELECT f.original_currency, min(f.reporting_date) FROM fact_delivery_hourly f \
CROSS JOIN LATERAL ( \
  SELECT r.rate_date, r.rate FROM fx_daily_rates r \
  WHERE ((r.source_currency = 'USD' AND r.target_currency = f.original_currency) \
      OR (r.source_currency = f.original_currency AND r.target_currency = 'USD')) \
    AND r.rate_date <= f.reporting_date \
  ORDER BY r.rate_date DESC, r.is_override DESC, (r.source_currency = 'USD') DESC LIMIT 1 \
) latest \
WHERE f.fx_provisional AND ($1::timestamptz IS NULL OR f.observed_at > $1) \
  AND (latest.rate_date = f.reporting_date OR latest.rate <> f.fx_rate_applied) \
GROUP BY f.original_currency ORDER BY f.original_currency";

impl Rollup {
    // Prices again the provisional rows of this pass that an fx.updated event could not reach because they were not
    // committed yet when it was handled.
    pub(super) async fn reprice_stale(&self, since: Option<DateTime<Utc>>) -> Result<RollupReport, RollupError> {
        let stale: Vec<(String, NaiveDate)> = sqlx::query_as(STALE).bind(since).fetch_all(&self.pool).await?;
        let mut report = RollupReport::default();
        for (currency, from) in stale {
            report.merge(self.reprice(&currency, from).await?);
        }
        Ok(report)
    }

    pub async fn apply_fx_updated(&self, event: &FxUpdated) -> Result<RollupReport, RollupError> {
        let rate_date = parse_date(event.rate_date.as_str())?;
        self.reprice(event.source_currency.as_str(), rate_date).await
    }

    async fn reprice(&self, currency: &str, rate_date: NaiveDate) -> Result<RollupReport, RollupError> {
        let dates: Vec<NaiveDate> = sqlx::query_scalar(
            "SELECT DISTINCT reporting_date FROM fact_delivery_hourly \
             WHERE original_currency = $1 AND reporting_date >= $2 AND (reporting_date = $2 OR fx_provisional) \
             ORDER BY reporting_date",
        )
        .bind(currency)
        .bind(rate_date)
        .fetch_all(&self.pool)
        .await?;

        let rates = PgFxRates::new(self.pool.clone());
        let mut quotes = Vec::with_capacity(dates.len());
        for date in &dates {
            match quote(&rates, currency, *date).await {
                Ok(priced) => quotes.push((*date, priced)),
                Err(FxFailure::NoRate { .. }) => {
                    tracing::warn!(currency, %date, "no FX Rate to price this date with, facts left as they are");
                }
                Err(FxFailure::Lookup(transient)) => return Err(RollupError::Fx(transient.detail)),
            }
        }

        let mut tx = self.begin().await?;
        let mut updated = 0;
        for (date, priced) in &quotes {
            let changed = sqlx::query(REPRICE)
                .bind(date)
                .bind(currency)
                .bind(priced.rate)
                .bind(priced.provisional)
                .execute(&mut *tx)
                .await?;
            updated += changed.rows_affected();
        }
        let keys = dirty::derive(&mut tx).await?;
        let applied = aggregates::apply(&mut tx, keys).await?;
        // Every App with Spend in this currency on these dates, changed now or by an earlier attempt of this event.
        let priced_dates: Vec<NaiveDate> = quotes.iter().map(|(date, _)| *date).collect();
        let affected: Vec<Uuid> = sqlx::query_scalar(
            "SELECT DISTINCT app_id FROM fact_delivery_hourly \
             WHERE original_currency = $1 AND reporting_date = ANY($2) AND app_id IS NOT NULL",
        )
        .bind(currency)
        .bind(&priced_dates)
        .fetch_all(&mut *tx)
        .await?;
        self.finish(tx, applied, updated, affected.into_iter().collect::<BTreeSet<_>>())
            .await
    }
}
