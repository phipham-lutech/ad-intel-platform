// The MMP writer: one Adjust batch (one app token, one day, one kind) is matched to our Campaigns, App and Creatives,
// then upserted into fact_cohort_daily, fact_cohort_country_daily, fact_active_ad_revenue or fact_skan_daily with
// ON CONFLICT ... WHERE IS DISTINCT FROM, so an unchanged payload updates nothing. The watermark of that day and kind
// turns ok in the same transaction. A batch fetched before the one already stored is skipped. Rows that match no
// tracked Campaign are not stored; the same transaction opens an orphan_campaign alert for each Adjust campaign among
// them (FR-EVA-05), so their Installs show up in Data Health instead of only in the log.

use std::sync::Arc;

use async_trait::async_trait;
use chrono::{DateTime, FixedOffset, NaiveDate};
use contracts::ingest_raw_v1::IngestRawKind;
use sqlx::{PgConnection, PgPool};

use crate::health::orphan;
use crate::ingest::rows::{FactRow, NormalizedBatch};
use crate::ingest::sink::{BatchSink, SinkError};
use crate::normalizers::adjust::{
    ActiveRevenueRecord, AdjustDirectory, CohortRecord, PgAdjustDirectory, ResolvedBatch, SOURCE, SkanRecord,
    resolve_batch,
};

use super::failure::Failure;

// What one write did. `written` counts the rows inserted or changed; an unchanged row is not counted.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct MmpWriteReport {
    pub matched: usize,
    pub unmatched: usize,
    pub written: u64,
    // orphan_campaign alerts this batch opened; an alert already open for the same Adjust campaign is not counted.
    pub orphan_alerts: u64,
    // The store already holds this day and kind from a payload fetched later: nothing was written.
    pub stale: bool,
}

pub struct PgMmpWriter {
    pool: PgPool,
    directory: Arc<dyn AdjustDirectory>,
}

impl PgMmpWriter {
    pub fn new(pool: PgPool) -> Self {
        let directory = Arc::new(PgAdjustDirectory::new(pool.clone()));
        Self { pool, directory }
    }

    pub async fn write_batch(&self, batch: &NormalizedBatch) -> Result<MmpWriteReport, SinkError> {
        let plan = Plan::new(batch)?;
        let resolved = resolve_batch(self.directory.as_ref(), &batch.rows)
            .await
            .map_err(|err| SinkError::Transient(err.to_string()))?;
        self.write_plan(&plan, &resolved).await.map_err(Failure::into_sink)
    }

    async fn write_plan(&self, plan: &Plan<'_>, resolved: &ResolvedBatch) -> Result<MmpWriteReport, Failure> {
        let mut report = MmpWriteReport {
            matched: resolved.cohorts.len() + resolved.active_revenue.len() + resolved.skan.len(),
            unmatched: resolved.unmatched.len(),
            ..MmpWriteReport::default()
        };
        if let Some((first, last)) = date_range(resolved) {
            // Own statement: it only locks a fact table while it creates a missing partition.
            sqlx::query("SELECT ensure_fact_partitions($1, $2)")
                .bind(first)
                .bind(last)
                .execute(&self.pool)
                .await?;
        }

        let mut tx = self.pool.begin().await?;
        // One writer per app token at a time, so the stale check and the watermark agree.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext('writer.mmp'), hashtext($1))")
            .bind(plan.app_token)
            .execute(&mut *tx)
            .await?;
        if is_stale(&mut tx, plan).await? {
            tx.commit().await?;
            report.stale = true;
            return Ok(report);
        }
        report.written = match plan.kind {
            IngestRawKind::Cohort => upsert_cohorts(&mut tx, &resolved.cohorts).await?,
            IngestRawKind::CohortCountry => upsert_country_cohorts(&mut tx, &resolved.cohorts).await?,
            IngestRawKind::ActiveAdRevenue => upsert_active_revenue(&mut tx, &resolved.active_revenue).await?,
            IngestRawKind::Skan => upsert_skan(&mut tx, &resolved.skan).await?,
            other => return Err(Failure::Invalid(format!("the MMP writer cannot store a {other} batch"))),
        };
        report.orphan_alerts = orphan::record(&mut tx, &resolved.unmatched).await?;
        mark_synced(&mut tx, plan).await?;
        tx.commit().await?;
        Ok(report)
    }
}

#[async_trait]
impl BatchSink for PgMmpWriter {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        let report = self.write_batch(batch).await?;
        tracing::info!(
            source = %batch.message.source,
            account = %batch.message.account_id,
            kind = %batch.message.kind,
            reporting_date = %batch.message.reporting_date,
            matched = report.matched,
            unmatched = report.unmatched,
            orphan_alerts = report.orphan_alerts,
            written = report.written,
            stale = report.stale,
            "mmp batch written"
        );
        Ok(())
    }
}

fn date_range(resolved: &ResolvedBatch) -> Option<(NaiveDate, NaiveDate)> {
    let dates = resolved
        .cohorts
        .iter()
        .map(|record| record.install_date)
        .chain(resolved.active_revenue.iter().map(|record| record.reporting_date))
        .chain(resolved.skan.iter().map(|record| record.postback_date));
    dates.fold(None, |range, date| match range {
        None => Some((date, date)),
        Some((first, last)) => Some((first.min(date), last.max(date))),
    })
}

// What a batch asks the writer to do, checked against what the MMP writer may store.
struct Plan<'a> {
    kind: IngestRawKind,
    kind_name: String,
    app_token: &'a str,
    reporting_date: NaiveDate,
    fetched_at: DateTime<FixedOffset>,
    sha256: &'a str,
    r2_key: &'a str,
}

impl<'a> Plan<'a> {
    fn new(batch: &'a NormalizedBatch) -> Result<Self, SinkError> {
        let message = &batch.message;
        if message.source.as_str() != SOURCE {
            return Err(SinkError::Rejected(format!(
                "the MMP writer cannot store a {} batch",
                message.source
            )));
        }
        let kind = message.kind;
        let fits = |row: &FactRow| match row {
            FactRow::Cohort(fact) if fact.country_code.is_some() => kind == IngestRawKind::CohortCountry,
            FactRow::Cohort(_) => kind == IngestRawKind::Cohort,
            FactRow::ActiveRevenue(_) => kind == IngestRawKind::ActiveAdRevenue,
            FactRow::Skan(_) => kind == IngestRawKind::Skan,
            FactRow::Delivery(_) | FactRow::CountryDelivery(_) | FactRow::Structure(_) => false,
        };
        if !matches!(
            kind,
            IngestRawKind::Cohort | IngestRawKind::CohortCountry | IngestRawKind::ActiveAdRevenue | IngestRawKind::Skan
        ) {
            return Err(SinkError::Rejected(format!(
                "the MMP writer cannot store a {kind} batch"
            )));
        }
        if let Some(row) = batch.rows.iter().find(|row| !fits(row)) {
            return Err(SinkError::Rejected(format!(
                "a {kind} batch carried a row of another kind: {}",
                row_kind(row)
            )));
        }
        let reporting_date = NaiveDate::parse_from_str(message.reporting_date.as_str(), "%Y-%m-%d")
            .map_err(|err| SinkError::Rejected(format!("reporting_date is not a date: {err}")))?;
        let fetched_at = DateTime::parse_from_rfc3339(message.fetched_at.as_str())
            .map_err(|err| SinkError::Rejected(format!("fetched_at is not a timestamp: {err}")))?;
        Ok(Self {
            kind,
            kind_name: kind.to_string(),
            app_token: message.account_id.as_str(),
            reporting_date,
            fetched_at,
            sha256: message.sha256.as_str(),
            r2_key: message.r2_key.as_str(),
        })
    }
}

fn row_kind(row: &FactRow) -> &'static str {
    match row {
        FactRow::Delivery(_) => "delivery",
        FactRow::CountryDelivery(_) => "delivery_country",
        FactRow::Cohort(fact) if fact.country_code.is_some() => "cohort_country",
        FactRow::Cohort(_) => "cohort",
        FactRow::ActiveRevenue(_) => "active_ad_revenue",
        FactRow::Skan(_) => "skan",
        FactRow::Structure(_) => "structure",
    }
}

// An Adjust payload covers a whole day, so its watermark sits on hour 0 of that day.
async fn is_stale(conn: &mut PgConnection, plan: &Plan<'_>) -> Result<bool, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM ingestion_watermarks \
           WHERE source = $1 AND account_ref = $2 AND reporting_date = $3 AND reporting_hour = 0 AND kind = $4 \
             AND last_synced_at > $5)",
    )
    .bind(SOURCE)
    .bind(plan.app_token)
    .bind(plan.reporting_date)
    .bind(&plan.kind_name)
    .bind(plan.fetched_at)
    .fetch_one(&mut *conn)
    .await
}

async fn mark_synced(conn: &mut PgConnection, plan: &Plan<'_>) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO ingestion_watermarks (source, adjust_app_token, reporting_date, reporting_hour, kind, status, \
           payload_sha256, r2_key, last_synced_at) \
         VALUES ($1, $2, $3, 0, $4, 'ok', $5, $6, $7) \
         ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO UPDATE SET \
           status = 'ok', payload_sha256 = EXCLUDED.payload_sha256, r2_key = EXCLUDED.r2_key, \
           last_synced_at = EXCLUDED.last_synced_at",
    )
    .bind(SOURCE)
    .bind(plan.app_token)
    .bind(plan.reporting_date)
    .bind(&plan.kind_name)
    .bind(plan.sha256)
    .bind(plan.r2_key)
    .bind(plan.fetched_at)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

fn json_text(value: &serde_json::Value) -> String {
    value.to_string()
}

async fn upsert_cohorts(conn: &mut PgConnection, records: &[CohortRecord]) -> Result<u64, Failure> {
    if records.is_empty() {
        return Ok(0);
    }
    let column = |pick: fn(&CohortRecord) -> String| records.iter().map(pick).collect::<Vec<_>>();
    let result = sqlx::query(
        "INSERT INTO fact_cohort_daily AS f (install_date, campaign_id, creative_id, app_id, os, is_skan, \
           attributed_installs, ad_rev, iap_rev, sub_rev, retention, mmp_clicks, mmp_impressions, finalized) \
         SELECT s.install_date, s.campaign_id, s.creative_id, s.app_id, s.os, s.is_skan, s.installs, \
           s.ad_rev::jsonb, s.iap_rev::jsonb, s.sub_rev::jsonb, s.retention::jsonb, s.clicks, s.impressions, \
           s.finalized \
         FROM unnest($1::date[], $2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::boolean[], $7::bigint[], \
           $8::text[], $9::text[], $10::text[], $11::text[], $12::bigint[], $13::bigint[], $14::boolean[]) \
           AS s(install_date, campaign_id, creative_id, app_id, os, is_skan, installs, ad_rev, iap_rev, sub_rev, \
             retention, clicks, impressions, finalized) \
         ON CONFLICT (install_date, campaign_id, creative_id, is_skan) DO UPDATE SET \
           app_id = EXCLUDED.app_id, os = EXCLUDED.os, attributed_installs = EXCLUDED.attributed_installs, \
           ad_rev = EXCLUDED.ad_rev, iap_rev = EXCLUDED.iap_rev, sub_rev = EXCLUDED.sub_rev, \
           retention = EXCLUDED.retention, mmp_clicks = EXCLUDED.mmp_clicks, \
           mmp_impressions = EXCLUDED.mmp_impressions, finalized = EXCLUDED.finalized, observed_at = now() \
         WHERE (f.app_id, f.os, f.attributed_installs, f.ad_rev, f.iap_rev, f.sub_rev, f.retention, f.mmp_clicks, \
             f.mmp_impressions, f.finalized) \
           IS DISTINCT FROM (EXCLUDED.app_id, EXCLUDED.os, EXCLUDED.attributed_installs, EXCLUDED.ad_rev, \
             EXCLUDED.iap_rev, EXCLUDED.sub_rev, EXCLUDED.retention, EXCLUDED.mmp_clicks, \
             EXCLUDED.mmp_impressions, EXCLUDED.finalized)",
    )
    .bind(records.iter().map(|record| record.install_date).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.campaign_id).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.creative_id).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.app_id).collect::<Vec<_>>())
    .bind(column(|record| record.os.as_str().to_owned()))
    .bind(records.iter().map(|record| record.is_skan).collect::<Vec<_>>())
    .bind(
        records
            .iter()
            .map(|record| record.attributed_installs)
            .collect::<Vec<_>>(),
    )
    .bind(column(|record| json_text(&record.ad_rev.to_json())))
    .bind(column(|record| json_text(&record.iap_rev.to_json())))
    .bind(column(|record| json_text(&record.sub_rev.to_json())))
    .bind(column(|record| json_text(&record.retention.to_json())))
    .bind(records.iter().map(|record| record.mmp_clicks).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.mmp_impressions).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.finalized).collect::<Vec<_>>())
    .execute(&mut *conn)
    .await?;
    Ok(result.rows_affected())
}

// A day's country rows replace the stored ones of the same Campaigns: a country Adjust no longer reports for a Campaign
// (its installs moved to another country or to ZZ) is deleted, so the countries of a Campaign still add up.
async fn upsert_country_cohorts(conn: &mut PgConnection, records: &[CohortRecord]) -> Result<u64, Failure> {
    if records.is_empty() {
        return Ok(0);
    }
    let countries = records
        .iter()
        .map(|record| {
            record
                .country_code
                .clone()
                .ok_or_else(|| Failure::Invalid("a cohort_country row has no country".to_owned()))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let dates: Vec<NaiveDate> = records.iter().map(|record| record.install_date).collect();
    let campaigns: Vec<sqlx::types::Uuid> = records.iter().map(|record| record.campaign_id).collect();
    let removed = sqlx::query(
        "DELETE FROM fact_cohort_country_daily f \
         WHERE (f.install_date, f.campaign_id) IN (SELECT * FROM unnest($1::date[], $2::uuid[])) \
           AND (f.install_date, f.campaign_id, f.country_code) NOT IN \
             (SELECT * FROM unnest($1::date[], $2::uuid[], $3::text[]))",
    )
    .bind(&dates)
    .bind(&campaigns)
    .bind(&countries)
    .execute(&mut *conn)
    .await?;
    let column = |pick: fn(&CohortRecord) -> String| records.iter().map(pick).collect::<Vec<_>>();
    let result = sqlx::query(
        "INSERT INTO fact_cohort_country_daily AS f (install_date, campaign_id, app_id, os, country_code, \
           attributed_installs, ad_rev, iap_rev, sub_rev, finalized) \
         SELECT s.install_date, s.campaign_id, s.app_id, s.os, s.country_code, s.installs, s.ad_rev::jsonb, \
           s.iap_rev::jsonb, s.sub_rev::jsonb, s.finalized \
         FROM unnest($1::date[], $2::uuid[], $3::uuid[], $4::text[], $5::text[], $6::bigint[], $7::text[], \
           $8::text[], $9::text[], $10::boolean[]) \
           AS s(install_date, campaign_id, app_id, os, country_code, installs, ad_rev, iap_rev, sub_rev, finalized) \
         ON CONFLICT (install_date, campaign_id, country_code) DO UPDATE SET \
           app_id = EXCLUDED.app_id, os = EXCLUDED.os, attributed_installs = EXCLUDED.attributed_installs, \
           ad_rev = EXCLUDED.ad_rev, iap_rev = EXCLUDED.iap_rev, sub_rev = EXCLUDED.sub_rev, \
           finalized = EXCLUDED.finalized, observed_at = now() \
         WHERE (f.app_id, f.os, f.attributed_installs, f.ad_rev, f.iap_rev, f.sub_rev, f.finalized) \
           IS DISTINCT FROM (EXCLUDED.app_id, EXCLUDED.os, EXCLUDED.attributed_installs, EXCLUDED.ad_rev, \
             EXCLUDED.iap_rev, EXCLUDED.sub_rev, EXCLUDED.finalized)",
    )
    .bind(&dates)
    .bind(&campaigns)
    .bind(records.iter().map(|record| record.app_id).collect::<Vec<_>>())
    .bind(column(|record| record.os.as_str().to_owned()))
    .bind(&countries)
    .bind(
        records
            .iter()
            .map(|record| record.attributed_installs)
            .collect::<Vec<_>>(),
    )
    .bind(column(|record| json_text(&record.ad_rev.to_json())))
    .bind(column(|record| json_text(&record.iap_rev.to_json())))
    .bind(column(|record| json_text(&record.sub_rev.to_json())))
    .bind(records.iter().map(|record| record.finalized).collect::<Vec<_>>())
    .execute(&mut *conn)
    .await?;
    Ok(result.rows_affected() + removed.rows_affected())
}

async fn upsert_active_revenue(conn: &mut PgConnection, records: &[ActiveRevenueRecord]) -> Result<u64, Failure> {
    if records.is_empty() {
        return Ok(0);
    }
    let result = sqlx::query(
        "INSERT INTO fact_active_ad_revenue AS f (reporting_date, app_id, os, campaign_id, ad_rev) \
         SELECT * FROM unnest($1::date[], $2::uuid[], $3::text[], $4::uuid[], $5::numeric[]) \
         ON CONFLICT (reporting_date, campaign_id) DO UPDATE SET \
           app_id = EXCLUDED.app_id, os = EXCLUDED.os, ad_rev = EXCLUDED.ad_rev, observed_at = now() \
         WHERE (f.app_id, f.os, f.ad_rev) IS DISTINCT FROM (EXCLUDED.app_id, EXCLUDED.os, EXCLUDED.ad_rev)",
    )
    .bind(records.iter().map(|record| record.reporting_date).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.app_id).collect::<Vec<_>>())
    .bind(
        records
            .iter()
            .map(|record| record.os.as_str().to_owned())
            .collect::<Vec<_>>(),
    )
    .bind(records.iter().map(|record| record.campaign_id).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.ad_rev).collect::<Vec<_>>())
    .execute(&mut *conn)
    .await?;
    Ok(result.rows_affected())
}

async fn upsert_skan(conn: &mut PgConnection, records: &[SkanRecord]) -> Result<u64, Failure> {
    if records.is_empty() {
        return Ok(0);
    }
    let values = records
        .iter()
        .map(|record| serde_json::to_string(&record.conversion_values))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| Failure::Invalid(format!("conversion values do not serialize: {err}")))?;
    let result = sqlx::query(
        "INSERT INTO fact_skan_daily AS f (postback_date, campaign_id, app_id, installs, conversion_values, \
           revenue_estimated, estimated) \
         SELECT s.postback_date, s.campaign_id, s.app_id, s.installs, s.conversion_values::jsonb, \
           s.revenue_estimated, s.estimated \
         FROM unnest($1::date[], $2::uuid[], $3::uuid[], $4::bigint[], $5::text[], $6::numeric[], $7::boolean[]) \
           AS s(postback_date, campaign_id, app_id, installs, conversion_values, revenue_estimated, estimated) \
         ON CONFLICT (postback_date, campaign_id) DO UPDATE SET \
           app_id = EXCLUDED.app_id, installs = EXCLUDED.installs, conversion_values = EXCLUDED.conversion_values, \
           revenue_estimated = EXCLUDED.revenue_estimated, estimated = EXCLUDED.estimated, observed_at = now() \
         WHERE (f.app_id, f.installs, f.conversion_values, f.revenue_estimated, f.estimated) \
           IS DISTINCT FROM (EXCLUDED.app_id, EXCLUDED.installs, EXCLUDED.conversion_values, \
             EXCLUDED.revenue_estimated, EXCLUDED.estimated)",
    )
    .bind(records.iter().map(|record| record.postback_date).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.campaign_id).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.app_id).collect::<Vec<_>>())
    .bind(records.iter().map(|record| record.installs).collect::<Vec<_>>())
    .bind(values)
    .bind(
        records
            .iter()
            .map(|record| record.revenue_estimated)
            .collect::<Vec<_>>(),
    )
    .bind(records.iter().map(|record| record.estimated).collect::<Vec<_>>())
    .execute(&mut *conn)
    .await?;
    Ok(result.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ingest::account::AccountContext;
    use crate::ingest::mmp::ActiveRevenueFact;
    use crate::ingest::rows::Os;
    use crate::ingest::testing::message_for_payload;

    fn batch(source: &str, kind: &str, rows: Vec<FactRow>) -> NormalizedBatch {
        NormalizedBatch {
            message: message_for_payload(source, "tok_a", kind, "2026-12-12", false, b"{}"),
            account: AccountContext::adjust("tok_a"),
            rows,
            warnings: Vec::new(),
            fx_provisional: false,
        }
    }

    fn revenue() -> FactRow {
        FactRow::ActiveRevenue(ActiveRevenueFact {
            revenue_date: NaiveDate::from_ymd_opt(2026, 12, 12).unwrap(),
            adjust_app_token: "tok_a".to_owned(),
            os: Some(Os::Android),
            campaign_external_id: "camp-1".to_owned(),
            ad_rev: "1".parse().unwrap(),
        })
    }

    #[test]
    fn an_adjust_batch_of_an_mmp_kind_is_planned_on_hour_zero_of_its_day() {
        let source = batch("adjust", "active_ad_revenue", vec![revenue()]);
        let plan = Plan::new(&source).unwrap();
        assert_eq!(plan.kind_name, "active_ad_revenue");
        assert_eq!(plan.app_token, "tok_a");
        assert_eq!(plan.reporting_date, NaiveDate::from_ymd_opt(2026, 12, 12).unwrap());
    }

    #[test]
    fn a_batch_that_is_not_adjust_or_not_an_mmp_kind_is_rejected() {
        assert!(matches!(
            Plan::new(&batch("meta", "delivery", Vec::new())),
            Err(SinkError::Rejected(_))
        ));
        assert!(matches!(
            Plan::new(&batch("adjust", "delivery", Vec::new())),
            Err(SinkError::Rejected(_))
        ));
    }

    #[test]
    fn a_row_of_another_kind_rejects_the_batch() {
        let mixed = batch("adjust", "cohort", vec![revenue()]);
        assert!(matches!(Plan::new(&mixed), Err(SinkError::Rejected(detail)) if detail.contains("active_ad_revenue")));
    }
}
