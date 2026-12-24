// The writer (spec 9.3): turns a normalized delivery batch into fact rows. The rows are COPYed into an UNLOGGED staging
// table and merged with INSERT ... ON CONFLICT DO UPDATE ... WHERE IS DISTINCT FROM, so an unchanged payload updates
// nothing. The same transaction judges the batch against the Anomaly Hold rules (FR-ING-08), keeps the held hours out
// of the fact table, stamps the watermarks, and logs a Spend revision together with its `spend.revised` event.

use std::collections::{HashMap, HashSet};

use async_trait::async_trait;
use chrono::{DateTime, FixedOffset, NaiveDate};
use contracts::ingest_raw_v1::{IngestRaw, IngestRawKind};
use sqlx::PgPool;
use sqlx::types::Uuid;

use crate::anomaly::{self, Assessment, HoldScope};
use crate::ingest::rows::{DeliveryFact, FactRow, NormalizedBatch};
use crate::ingest::sink::{BatchSink, SinkError};
use crate::ingest::time::ReportingSlot;

pub mod config;
mod copy;
mod country;
mod facts;
mod failure;
mod mmp;
pub mod outbox;
pub mod release;
mod structure;
mod structure_watermark;
mod unallocated;
mod unchanged;
mod watermark;

pub use config::{Clock, WriterConfig, system_clock};
pub use country::{CountryWriteReport, PgCountryWriter};
pub use facts::RevisionDraft;
pub use mmp::{MmpWriteReport, PgMmpWriter};
pub use release::{HeldBatchLoader, ReleaseReport};
pub use structure_watermark::PgStructureWatermark;

use failure::Failure;

// What one write did. `unchanged` rows were compared with the stored ones and left alone.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct WriteReport {
    pub staged: usize,
    pub inserted: u64,
    pub updated: u64,
    pub unchanged: u64,
    // Reporting Hours kept out of the fact table by an Anomaly Hold.
    pub held_slots: usize,
    // Reporting Hours left alone because the store already holds newer or finer data for them.
    pub skipped_slots: usize,
    pub revisions: usize,
}

pub struct PgWriter {
    pool: PgPool,
    config: WriterConfig,
    clock: Clock,
}

impl PgWriter {
    pub fn new(pool: PgPool) -> Self {
        Self {
            pool,
            config: WriterConfig::from_env(),
            clock: system_clock(),
        }
    }

    pub fn with_config(mut self, config: WriterConfig) -> Self {
        self.config = config;
        self
    }

    pub fn with_clock(mut self, clock: Clock) -> Self {
        self.clock = clock;
        self
    }

    // Writes `batch`. `only` narrows the write to those Reporting Hours; it is how a released hold applies its payload
    // without touching the other hours that payload covers.
    pub async fn write_batch(
        &self,
        batch: &NormalizedBatch,
        only: Option<&HashSet<ReportingSlot>>,
    ) -> Result<WriteReport, SinkError> {
        let plan = Plan::new(batch, only)?;
        if plan.slots.is_empty() {
            return Ok(WriteReport::default());
        }
        self.write_plan(&plan).await.map_err(Failure::into_sink)
    }

    async fn write_plan(&self, plan: &Plan<'_>) -> Result<WriteReport, Failure> {
        let mut report = WriteReport::default();
        let dates = plan.rows.iter().map(|fact| fact.reporting_date);
        if let (Some(first), Some(last)) = (dates.clone().min(), dates.max()) {
            // Own statement: it only locks a fact table while it creates a missing partition.
            sqlx::query("SELECT ensure_fact_partitions($1, $2)")
                .bind(first)
                .bind(last)
                .execute(&self.pool)
                .await?;
        }

        let mut tx = self.pool.begin().await?;
        let scope = HoldScope {
            source: plan.source,
            ad_account_id: plan.ad_account_id,
        };
        // One writer per Ad Account at a time: the hold and revision checks read what the previous batch left behind.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext('writer.delivery'), hashtext($1))")
            .bind(plan.ad_account_id.to_string())
            .execute(&mut *tx)
            .await?;
        let batch_id: Uuid = sqlx::query_scalar("SELECT gen_random_uuid()")
            .fetch_one(&mut *tx)
            .await?;

        let resolved = structure::resolve(&mut tx, plan.source, plan.ad_account_id, &plan.rows).await?;
        let staged = plan
            .rows
            .iter()
            .map(|fact| resolved.stage(fact))
            .collect::<Result<Vec<_>, _>>()?;
        copy::stage(&mut tx, batch_id, &staged, self.config.copy_chunk_bytes).await?;
        report.staged = staged.len();

        let stamp = plan.stamp();
        let skipped = watermark::skipped_slots(&mut tx, &stamp, &plan.slots).await?;
        facts::unstage_slots(&mut tx, batch_id, &sorted(&skipped)).await?;
        let live: Vec<ReportingSlot> = plan
            .slots
            .iter()
            .copied()
            .filter(|slot| !skipped.contains(slot))
            .collect();
        report.skipped_slots = skipped.len();
        // Before the anomaly rules: they add the stored rows a batch does not carry to the total of its hour.
        let settled = unallocated::stage_settled(&mut tx, batch_id, plan.source, plan.ad_account_id, &live).await?;
        unallocated::subtract_unlisted_ads(&mut tx, batch_id, plan.source).await?;

        // Hours that repeat what is stored skip the rules and the upsert; only their watermark moves.
        let repeated = unchanged::unchanged_slots(&mut tx, batch_id, &stamp, &live).await?;
        facts::unstage_slots(&mut tx, batch_id, &sorted(&repeated)).await?;
        let fresh: Vec<ReportingSlot> = live.iter().copied().filter(|slot| !repeated.contains(slot)).collect();

        let assessment = Assessment {
            config: &self.config.anomaly,
            scope,
            batch_id,
            fetched_at: plan.fetched_at,
        };
        // A day-level backfill puts the whole day on hour 0, which says nothing about how that hour usually looks.
        let decisions = if plan.message.hourly_unavailable || fresh.is_empty() {
            HashMap::new()
        } else {
            anomaly::assess(&mut tx, &assessment, &fresh).await?
        };
        let held: HashSet<ReportingSlot> = decisions
            .iter()
            .filter(|(_, decision)| decision.hold)
            .map(|(slot, _)| *slot)
            .collect();
        facts::unstage_slots(&mut tx, batch_id, &sorted(&held)).await?;
        report.held_slots = held.len();
        watermark::upsert(&mut tx, &stamp, &live, &held).await?;
        // Not blocking: a rule that fired still writes the hour, but the hour is marked suspect for a re-pull and a
        // reconciliation. An hour the batch wrote with no finding clears a earlier mark. A repeated hour was not judged,
        // so the time of its last check stays.
        let fired = |d: &anomaly::SlotDecision| !d.create.is_empty() || !d.refresh.is_empty();
        let suspicious: Vec<ReportingSlot> = decisions.iter().filter(|(_, d)| fired(d)).map(|(s, _)| *s).collect();
        let clean: Vec<ReportingSlot> = fresh
            .iter()
            .copied()
            .filter(|s| !decisions.get(s).is_some_and(fired))
            .collect();
        watermark::mark_suspect(&mut tx, &stamp, &suspicious, &clean).await?;
        anomaly::record(&mut tx, scope, &decisions).await?;
        let written: Vec<ReportingSlot> = live.iter().copied().filter(|slot| !held.contains(slot)).collect();
        anomaly::holds::resolve_alerts_for_slots(&mut tx, scope, &written).await?;

        let today = config::reporting_today((self.clock)());
        let window_start = today - chrono::Duration::days(i64::from(self.config.revision_window_days));
        let drafts = facts::revisions_before(&mut tx, batch_id, plan.ad_account_id, window_start, today).await?;
        let inserted = facts::count_new(&mut tx, batch_id).await?;
        let written_rows = facts::upsert(&mut tx, batch_id).await?;
        for draft in &drafts {
            facts::record_revision(&mut tx, plan.ad_account_id, draft).await?;
            outbox::enqueue_spend_revised(&mut tx, plan.source, plan.ad_account_id, draft, (self.clock)()).await?;
        }
        facts::clear_staging(&mut tx, batch_id).await?;
        tx.commit().await?;

        let written_set: HashSet<ReportingSlot> = written.iter().copied().collect();
        let kept = plan
            .rows
            .iter()
            .map(|fact| ReportingSlot {
                date: fact.reporting_date,
                hour: fact.reporting_hour,
            })
            .chain(settled)
            .filter(|slot| written_set.contains(slot))
            .count() as u64;
        report.inserted = inserted;
        report.updated = written_rows.saturating_sub(inserted);
        report.unchanged = kept.saturating_sub(written_rows);
        report.revisions = drafts.len();
        Ok(report)
    }
}

fn sorted(slots: &HashSet<ReportingSlot>) -> Vec<ReportingSlot> {
    let mut list: Vec<ReportingSlot> = slots.iter().copied().collect();
    list.sort_by_key(|slot| (slot.date, slot.hour));
    list
}

#[async_trait]
impl BatchSink for PgWriter {
    async fn write(&self, batch: &NormalizedBatch) -> Result<(), SinkError> {
        let report = self.write_batch(batch, None).await?;
        tracing::info!(
            source = %batch.message.source,
            account = %batch.message.account_id,
            staged = report.staged,
            inserted = report.inserted,
            updated = report.updated,
            unchanged = report.unchanged,
            held_slots = report.held_slots,
            skipped_slots = report.skipped_slots,
            revisions = report.revisions,
            "delivery batch written"
        );
        Ok(())
    }
}

// What a batch asks the writer to do, checked and cut down to what this write may touch.
struct Plan<'a> {
    message: &'a IngestRaw,
    source: &'a str,
    ad_account_id: Uuid,
    fetched_at: DateTime<FixedOffset>,
    rows: Vec<&'a DeliveryFact>,
    slots: Vec<ReportingSlot>,
}

impl<'a> Plan<'a> {
    fn new(batch: &'a NormalizedBatch, only: Option<&HashSet<ReportingSlot>>) -> Result<Self, SinkError> {
        let message = &batch.message;
        if message.kind != IngestRawKind::Delivery {
            return Err(SinkError::Rejected(format!(
                "the delivery writer cannot store a {} batch",
                message.kind
            )));
        }
        let ad_account_id = batch.account.ad_account_id.ok_or_else(|| {
            SinkError::Rejected(format!(
                "a delivery batch of {} needs an Ad Account row",
                message.account_id
            ))
        })?;
        let fetched_at = DateTime::parse_from_rfc3339(message.fetched_at.as_str())
            .map_err(|err| SinkError::Rejected(format!("fetched_at is not a timestamp: {err}")))?;
        let allowed = |slot: &ReportingSlot| only.is_none_or(|only| only.contains(slot));

        let mut rows = Vec::with_capacity(batch.rows.len());
        for row in &batch.rows {
            let FactRow::Delivery(fact) = row else {
                return Err(SinkError::Rejected(
                    "a delivery batch carried a row that is not delivery".to_owned(),
                ));
            };
            if fact.platform_code != message.source.as_str() {
                return Err(SinkError::Rejected(format!(
                    "a {} row came in a {} batch",
                    fact.platform_code, message.source
                )));
            }
            let slot = ReportingSlot {
                date: fact.reporting_date,
                hour: fact.reporting_hour,
            };
            if allowed(&slot) {
                rows.push(fact);
            }
        }

        let mut slots: HashSet<ReportingSlot> = rows
            .iter()
            .map(|fact| ReportingSlot {
                date: fact.reporting_date,
                hour: fact.reporting_hour,
            })
            .collect();
        // Hours the payload covers count even when no ad delivered in them, and a day-level payload covers hour 0.
        let covered_date = NaiveDate::parse_from_str(message.reporting_date.as_str(), "%Y-%m-%d")
            .map_err(|err| SinkError::Rejected(format!("reporting_date is not a date: {err}")))?;
        let covered_hours: Vec<u8> = if message.hourly_unavailable {
            vec![0]
        } else {
            message
                .hours
                .iter()
                .filter_map(|hour| u8::try_from(hour.get()).ok())
                .collect()
        };
        for hour in covered_hours {
            let slot = ReportingSlot {
                date: covered_date,
                hour,
            };
            if allowed(&slot) {
                slots.insert(slot);
            }
        }
        Ok(Self {
            message,
            source: message.source.as_str(),
            ad_account_id,
            fetched_at,
            rows,
            slots: sorted(&slots),
        })
    }

    fn stamp(&self) -> watermark::Stamp<'_> {
        watermark::Stamp {
            source: self.source,
            ad_account_id: self.ad_account_id,
            fetched_at: self.fetched_at,
            sha256: self.message.sha256.as_str(),
            r2_key: self.message.r2_key.as_str(),
            fx_provisional: self.message.fx_provisional,
            hourly_unavailable: self.message.hourly_unavailable,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ingest::account::AccountContext;
    use crate::ingest::mmp::ActiveRevenueFact;
    use crate::ingest::rows::Os;
    use crate::ingest::testing::message_for_payload;

    fn date(text: &str) -> NaiveDate {
        NaiveDate::parse_from_str(text, "%Y-%m-%d").unwrap()
    }

    fn fact(day: &str, hour: u8) -> DeliveryFact {
        DeliveryFact {
            platform_code: "meta".to_owned(),
            ad_external_id: "ad-1".to_owned(),
            campaign_external_id: "camp-1".to_owned(),
            reporting_date: date(day),
            reporting_hour: hour,
            hourly_unavailable: false,
            os: Some(Os::Android),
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
        }
    }

    fn batch_with(kind: &str, hours: &[u8], hourly_unavailable: bool, rows: Vec<DeliveryFact>) -> NormalizedBatch {
        let message = message_for_payload("meta", "act_1", kind, "2026-12-12", hourly_unavailable, b"{}");
        let mut value = serde_json::to_value(&message).unwrap();
        value["hours"] = serde_json::json!(hours);
        NormalizedBatch {
            message: serde_json::from_value(value).unwrap(),
            account: AccountContext {
                source: "meta".to_owned(),
                external_id: "act_1".to_owned(),
                ad_account_id: Some(Uuid::from_u128(1)),
                currency: Some("USD".to_owned()),
                timezone: crate::ingest::time::REPORTING_TIMEZONE,
            },
            rows: rows.into_iter().map(FactRow::Delivery).collect(),
            warnings: Vec::new(),
            fx_provisional: false,
        }
    }

    fn slot(day: &str, hour: u8) -> ReportingSlot {
        ReportingSlot { date: date(day), hour }
    }

    #[test]
    fn slots_are_the_hours_of_the_rows_and_the_hours_the_payload_covers() {
        let batch = batch_with(
            "delivery",
            &[3, 4],
            false,
            vec![fact("2026-12-13", 2), fact("2026-12-12", 23)],
        );
        let plan = Plan::new(&batch, None).unwrap();
        assert_eq!(
            plan.slots,
            vec![
                slot("2026-12-12", 3),
                slot("2026-12-12", 4),
                slot("2026-12-12", 23),
                slot("2026-12-13", 2)
            ]
        );
        assert_eq!(plan.rows.len(), 2);
    }

    #[test]
    fn a_day_level_payload_covers_hour_zero_even_without_rows() {
        let batch = batch_with("delivery", &[], true, Vec::new());
        assert_eq!(Plan::new(&batch, None).unwrap().slots, vec![slot("2026-12-12", 0)]);
    }

    #[test]
    fn a_narrowed_write_keeps_only_the_requested_hours_and_their_rows() {
        let batch = batch_with(
            "delivery",
            &[3, 4],
            false,
            vec![fact("2026-12-12", 3), fact("2026-12-12", 9)],
        );
        let only: HashSet<ReportingSlot> = [slot("2026-12-12", 3)].into_iter().collect();
        let plan = Plan::new(&batch, Some(&only)).unwrap();
        assert_eq!(plan.slots, vec![slot("2026-12-12", 3)]);
        assert_eq!(plan.rows.len(), 1);
        assert_eq!(plan.rows[0].reporting_hour, 3);
    }

    #[test]
    fn only_delivery_batches_of_an_ad_account_with_matching_rows_are_accepted() {
        let structure = batch_with("structure", &[], false, Vec::new());
        assert!(matches!(Plan::new(&structure, None), Err(SinkError::Rejected(_))));

        let mut orphan = batch_with("delivery", &[], false, vec![fact("2026-12-12", 1)]);
        orphan.account.ad_account_id = None;
        assert!(matches!(Plan::new(&orphan, None), Err(SinkError::Rejected(_))));

        let mut foreign = fact("2026-12-12", 1);
        foreign.platform_code = "google".to_owned();
        let mixed = batch_with("delivery", &[], false, vec![foreign]);
        assert!(matches!(Plan::new(&mixed, None), Err(SinkError::Rejected(_))));
    }

    #[test]
    fn a_delivery_batch_carrying_a_non_delivery_row_is_rejected() {
        let mut batch = batch_with("delivery", &[1], false, vec![fact("2026-12-12", 1)]);
        batch.rows.push(FactRow::ActiveRevenue(ActiveRevenueFact {
            revenue_date: date("2026-12-12"),
            adjust_app_token: "token".to_owned(),
            os: None,
            campaign_external_id: "camp-1".to_owned(),
            ad_rev: "1".parse().unwrap(),
        }));
        assert!(matches!(Plan::new(&batch, None), Err(SinkError::Rejected(_))));
    }
}
