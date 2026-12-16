// The writer of by-country delivery (kind delivery_country). One payload is every ad of one Ad Account on one day, so
// the batch replaces what the store holds for that Ad Account and day: rows it no longer lists are deleted (never by an
// empty payload), the others are upserted with ON CONFLICT ... WHERE IS DISTINCT FROM. No Anomaly Hold and no Spend
// revision: those belong to the hourly Spend that Cost Export reads, which this table never feeds.

use std::collections::BTreeSet;

use async_trait::async_trait;
use chrono::{DateTime, FixedOffset, NaiveDate};
use contracts::ingest_raw_v1::{IngestRaw, IngestRawKind};
use sqlx::types::Uuid;
use sqlx::{PgConnection, PgPool};

use super::copy::StagedRow;
use super::failure::Failure;
use super::structure;
use crate::ingest::rows::{CountryDeliveryFact, DeliveryFact, FactRow, NormalizedBatch};
use crate::ingest::sink::{BatchSink, SinkError};

const KIND: &str = "delivery_country";

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct CountryWriteReport {
    pub rows: usize,
    pub written: u64,
    pub removed: u64,
    // The store already holds these days from a payload fetched later: nothing was written.
    pub stale: bool,
}

pub struct PgCountryWriter {
    pool: PgPool,
}

impl PgCountryWriter {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }

    pub async fn write_batch(&self, batch: &NormalizedBatch) -> Result<CountryWriteReport, SinkError> {
        let plan = Plan::new(batch)?;
        self.write_plan(&plan).await.map_err(Failure::into_sink)
    }

    async fn write_plan(&self, plan: &Plan<'_>) -> Result<CountryWriteReport, Failure> {
        let mut report = CountryWriteReport {
            rows: plan.rows.len(),
            ..CountryWriteReport::default()
        };
        if let (Some(first), Some(last)) = (plan.dates.first(), plan.dates.last()) {
            // Own statement: it only locks a fact table while it creates a missing partition.
            sqlx::query("SELECT ensure_fact_partitions($1, $2)")
                .bind(first)
                .bind(last)
                .execute(&self.pool)
                .await?;
        }
        let mut tx = self.pool.begin().await?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext('writer.delivery_country'), hashtext($1))")
            .bind(plan.ad_account_id.to_string())
            .execute(&mut *tx)
            .await?;
        if is_stale(&mut tx, plan).await? {
            tx.commit().await?;
            report.stale = true;
            return Ok(report);
        }
        let deliveries: Vec<&DeliveryFact> = plan.rows.iter().map(|row| &row.delivery).collect();
        let resolved = structure::resolve(&mut tx, plan.source, plan.ad_account_id, &deliveries).await?;
        let staged = plan
            .rows
            .iter()
            .map(|row| resolved.stage(&row.delivery).map(|staged| (row, staged)))
            .collect::<Result<Vec<_>, _>>()?;
        report.removed = remove_missing(&mut tx, plan, &staged).await?;
        report.written = upsert(&mut tx, &staged).await?;
        mark_synced(&mut tx, plan).await?;
        tx.commit().await?;
        Ok(report)
    }
}

#[async_trait]
impl BatchSink for PgCountryWriter {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        let report = self.write_batch(batch).await?;
        tracing::info!(
            source = %batch.message.source,
            account = %batch.message.account_id,
            reporting_date = %batch.message.reporting_date,
            rows = report.rows,
            written = report.written,
            removed = report.removed,
            stale = report.stale,
            "delivery country batch written"
        );
        Ok(())
    }
}

struct Plan<'a> {
    message: &'a IngestRaw,
    source: &'a str,
    ad_account_id: Uuid,
    fetched_at: DateTime<FixedOffset>,
    rows: Vec<&'a CountryDeliveryFact>,
    // The day the payload covers and every day a row sits on, oldest first.
    dates: Vec<NaiveDate>,
}

impl<'a> Plan<'a> {
    fn new(batch: &'a NormalizedBatch) -> Result<Self, SinkError> {
        let message = &batch.message;
        if message.kind != IngestRawKind::DeliveryCountry {
            return Err(SinkError::Rejected(format!(
                "the country writer cannot store a {} batch",
                message.kind
            )));
        }
        let ad_account_id = batch.account.ad_account_id.ok_or_else(|| {
            SinkError::Rejected(format!(
                "a country batch of {} needs an Ad Account row",
                message.account_id
            ))
        })?;
        let fetched_at = DateTime::parse_from_rfc3339(message.fetched_at.as_str())
            .map_err(|err| SinkError::Rejected(format!("fetched_at is not a timestamp: {err}")))?;
        let covered = NaiveDate::parse_from_str(message.reporting_date.as_str(), "%Y-%m-%d")
            .map_err(|err| SinkError::Rejected(format!("reporting_date is not a date: {err}")))?;
        let mut rows = Vec::with_capacity(batch.rows.len());
        for row in &batch.rows {
            let FactRow::CountryDelivery(fact) = row else {
                return Err(SinkError::Rejected(
                    "a country batch carried a row that is not by-country delivery".to_owned(),
                ));
            };
            if fact.delivery.platform_code != message.source.as_str() {
                return Err(SinkError::Rejected(format!(
                    "a {} row came in a {} batch",
                    fact.delivery.platform_code, message.source
                )));
            }
            rows.push(fact);
        }
        let dates: BTreeSet<NaiveDate> = rows
            .iter()
            .map(|row| row.delivery.reporting_date)
            .chain([covered])
            .collect();
        Ok(Self {
            message,
            source: message.source.as_str(),
            ad_account_id,
            fetched_at,
            rows,
            dates: dates.into_iter().collect(),
        })
    }
}

async fn is_stale(conn: &mut PgConnection, plan: &Plan<'_>) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM ingestion_watermarks \
           WHERE source = $1 AND account_ref = $2 AND reporting_date = ANY($3) AND reporting_hour = 0 AND kind = $4 \
             AND last_synced_at > $5)",
    )
    .bind(plan.source)
    .bind(plan.ad_account_id.to_string())
    .bind(&plan.dates)
    .bind(KIND)
    .bind(plan.fetched_at)
    .fetch_one(&mut *conn)
    .await
}

// The payload lists every ad of the Ad Account that delivered on its days, so a stored row it no longer lists (an ad or
// a country that dropped out after a platform adjustment) is gone from the source too.
async fn remove_missing(
    conn: &mut PgConnection,
    plan: &Plan<'_>,
    staged: &[(&&CountryDeliveryFact, StagedRow<'_>)],
) -> Result<u64, sqlx::Error> {
    // An empty payload removes nothing: a quiet day is rare, an empty answer from the platform is not.
    if staged.is_empty() {
        return Ok(0);
    }
    let dates: Vec<NaiveDate> = staged.iter().map(|(row, _)| row.delivery.reporting_date).collect();
    let ads: Vec<Uuid> = staged.iter().map(|(_, staged)| staged.ad_id).collect();
    let countries: Vec<&str> = staged.iter().map(|(row, _)| row.country_code.as_str()).collect();
    let result = sqlx::query(
        "DELETE FROM fact_delivery_country_daily f USING campaigns c \
         WHERE c.id = f.campaign_id AND c.ad_account_id = $1 AND f.reporting_date = ANY($2) \
           AND (f.reporting_date, f.ad_id, f.country_code) NOT IN \
             (SELECT * FROM unnest($3::date[], $4::uuid[], $5::text[]))",
    )
    .bind(plan.ad_account_id)
    .bind(&plan.dates)
    .bind(&dates)
    .bind(&ads)
    .bind(&countries)
    .execute(&mut *conn)
    .await?;
    Ok(result.rows_affected())
}

async fn upsert(conn: &mut PgConnection, staged: &[(&&CountryDeliveryFact, StagedRow<'_>)]) -> Result<u64, Failure> {
    if staged.is_empty() {
        return Ok(0);
    }
    let fact = |pick: fn(&DeliveryFact) -> Option<i64>| staged.iter().map(|(row, _)| pick(&row.delivery)).collect();
    let installs_click: Vec<Option<i64>> = fact(|fact| fact.click_through_installs);
    let installs_view: Vec<Option<i64>> = fact(|fact| fact.view_through_installs);
    let hook_views: Vec<Option<i64>> = fact(|fact| fact.hook_views);
    let result = sqlx::query(
        "INSERT INTO fact_delivery_country_daily AS f (reporting_date, ad_id, campaign_id, app_id, os, platform_code, \
           country_code, spend_original, original_currency, fx_rate_applied, fx_provisional, spend_usd, impressions, \
           link_clicks, all_clicks, click_through_installs, view_through_installs, hook_views, account_calendar_day) \
         SELECT * FROM unnest($1::date[], $2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::text[], $7::text[], \
           $8::numeric[], $9::text[], $10::numeric[], $11::boolean[], $12::numeric[], $13::bigint[], $14::bigint[], \
           $15::bigint[], $16::bigint[], $17::bigint[], $18::bigint[], $19::boolean[]) \
         ON CONFLICT (reporting_date, ad_id, country_code) DO UPDATE SET \
           campaign_id = EXCLUDED.campaign_id, app_id = EXCLUDED.app_id, os = EXCLUDED.os, \
           platform_code = EXCLUDED.platform_code, spend_original = EXCLUDED.spend_original, \
           original_currency = EXCLUDED.original_currency, fx_rate_applied = EXCLUDED.fx_rate_applied, \
           fx_provisional = EXCLUDED.fx_provisional, spend_usd = EXCLUDED.spend_usd, \
           impressions = EXCLUDED.impressions, link_clicks = EXCLUDED.link_clicks, all_clicks = EXCLUDED.all_clicks, \
           click_through_installs = EXCLUDED.click_through_installs, \
           view_through_installs = EXCLUDED.view_through_installs, hook_views = EXCLUDED.hook_views, \
           account_calendar_day = EXCLUDED.account_calendar_day, observed_at = now() \
         WHERE (f.campaign_id, f.app_id, f.os, f.platform_code, f.spend_original, f.original_currency, \
                f.fx_rate_applied, f.fx_provisional, f.spend_usd, f.impressions, f.link_clicks, f.all_clicks, \
                f.click_through_installs, f.view_through_installs, f.hook_views, f.account_calendar_day) \
           IS DISTINCT FROM \
               (EXCLUDED.campaign_id, EXCLUDED.app_id, EXCLUDED.os, EXCLUDED.platform_code, EXCLUDED.spend_original, \
                EXCLUDED.original_currency, EXCLUDED.fx_rate_applied, EXCLUDED.fx_provisional, EXCLUDED.spend_usd, \
                EXCLUDED.impressions, EXCLUDED.link_clicks, EXCLUDED.all_clicks, EXCLUDED.click_through_installs, \
                EXCLUDED.view_through_installs, EXCLUDED.hook_views, EXCLUDED.account_calendar_day)",
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.reporting_date)
            .collect::<Vec<_>>(),
    )
    .bind(staged.iter().map(|(_, staged)| staged.ad_id).collect::<Vec<_>>())
    .bind(staged.iter().map(|(_, staged)| staged.campaign_id).collect::<Vec<_>>())
    .bind(staged.iter().map(|(_, staged)| staged.app_id).collect::<Vec<_>>())
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.os.map(|os| os.as_str()))
            .collect::<Vec<_>>(),
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.platform_code.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.country_code.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.spend_original)
            .collect::<Vec<_>>(),
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.original_currency.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.fx_rate_applied)
            .collect::<Vec<_>>(),
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.fx_provisional)
            .collect::<Vec<_>>(),
    )
    .bind(staged.iter().map(|(row, _)| row.delivery.spend_usd).collect::<Vec<_>>())
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.impressions)
            .collect::<Vec<_>>(),
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.link_clicks)
            .collect::<Vec<_>>(),
    )
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.delivery.all_clicks)
            .collect::<Vec<_>>(),
    )
    .bind(installs_click)
    .bind(installs_view)
    .bind(hook_views)
    .bind(
        staged
            .iter()
            .map(|(row, _)| row.account_calendar_day)
            .collect::<Vec<_>>(),
    )
    .execute(&mut *conn)
    .await?;
    Ok(result.rows_affected())
}

async fn mark_synced(conn: &mut PgConnection, plan: &Plan<'_>) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO ingestion_watermarks (source, ad_account_id, reporting_date, reporting_hour, kind, status, \
           payload_sha256, r2_key, fx_provisional, last_synced_at) \
         SELECT $1, $2, d, 0, $4, 'ok', $5, $6, $7, $8 FROM unnest($3::date[]) AS d \
         ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO UPDATE SET \
           status = 'ok', payload_sha256 = EXCLUDED.payload_sha256, r2_key = EXCLUDED.r2_key, \
           fx_provisional = EXCLUDED.fx_provisional, last_synced_at = EXCLUDED.last_synced_at",
    )
    .bind(plan.source)
    .bind(plan.ad_account_id)
    .bind(&plan.dates)
    .bind(KIND)
    .bind(plan.message.sha256.as_str())
    .bind(plan.message.r2_key.as_str())
    .bind(plan.rows.iter().any(|row| row.delivery.fx_provisional) || plan.message.fx_provisional)
    .bind(plan.fetched_at)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ingest::account::AccountContext;
    use crate::ingest::mmp::ActiveRevenueFact;
    use crate::ingest::testing::message_for_payload;

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn fact(day: &str, country: &str) -> CountryDeliveryFact {
        CountryDeliveryFact {
            country_code: country.to_owned(),
            account_calendar_day: false,
            delivery: DeliveryFact {
                platform_code: "meta".to_owned(),
                ad_external_id: "ad-1".to_owned(),
                campaign_external_id: "camp-1".to_owned(),
                reporting_date: date(day),
                reporting_hour: 0,
                hourly_unavailable: false,
                os: None,
                spend_original: "1".parse().unwrap(),
                original_currency: "USD".to_owned(),
                fx_rate_applied: "1".parse().unwrap(),
                fx_provisional: false,
                spend_usd: "1".parse().unwrap(),
                impressions: 1,
                link_clicks: 1,
                all_clicks: 1,
                click_through_installs: None,
                view_through_installs: None,
                hook_views: None,
                video_plays: None,
            },
        }
    }

    fn batch(kind: &str, rows: Vec<FactRow>) -> NormalizedBatch {
        NormalizedBatch {
            message: message_for_payload("meta", "act_1", kind, "2026-12-12", false, b"{}"),
            account: AccountContext {
                source: "meta".to_owned(),
                external_id: "act_1".to_owned(),
                ad_account_id: Some(Uuid::from_u128(1)),
                currency: Some("USD".to_owned()),
                timezone: crate::ingest::time::REPORTING_TIMEZONE,
            },
            rows,
            warnings: Vec::new(),
            fx_provisional: false,
        }
    }

    #[test]
    fn a_plan_covers_the_payload_day_and_every_row_day() {
        let source = batch(
            "delivery_country",
            vec![
                FactRow::CountryDelivery(fact("2026-12-13", "US")),
                FactRow::CountryDelivery(fact("2026-12-12", "ZZ")),
            ],
        );
        let plan = Plan::new(&source).unwrap();
        assert_eq!(plan.dates, vec![date("2026-12-12"), date("2026-12-13")]);
        assert_eq!(plan.rows.len(), 2);

        let empty = batch("delivery_country", Vec::new());
        assert_eq!(Plan::new(&empty).unwrap().dates, vec![date("2026-12-12")]);
    }

    #[test]
    fn only_a_by_country_batch_of_an_ad_account_with_its_own_rows_is_accepted() {
        assert!(matches!(
            Plan::new(&batch("delivery", Vec::new())),
            Err(SinkError::Rejected(_))
        ));
        let mut orphan = batch("delivery_country", Vec::new());
        orphan.account.ad_account_id = None;
        assert!(matches!(Plan::new(&orphan), Err(SinkError::Rejected(_))));

        let mut foreign = fact("2026-12-12", "US");
        foreign.delivery.platform_code = "google".to_owned();
        let mixed = batch("delivery_country", vec![FactRow::CountryDelivery(foreign)]);
        assert!(matches!(Plan::new(&mixed), Err(SinkError::Rejected(_))));

        let other = batch(
            "delivery_country",
            vec![FactRow::ActiveRevenue(ActiveRevenueFact {
                revenue_date: date("2026-12-12"),
                adjust_app_token: "tok".to_owned(),
                os: None,
                campaign_external_id: "camp-1".to_owned(),
                ad_rev: "1".parse().unwrap(),
            })],
        );
        assert!(matches!(Plan::new(&other), Err(SinkError::Rejected(_))));
    }
}
