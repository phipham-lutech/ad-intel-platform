// Anomaly Hold (FR-ING-08): judges every Reporting Hour of a batch against the 7 day same-hour average of the Ad
// Account before the writer stores it, and keeps track of the holds it opens and releases.

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset, TimeZone};
use sqlx::PgConnection;
use sqlx::types::Uuid;

pub mod decide;
pub mod history;
pub mod holds;
pub mod rules;

pub use decide::{PriorHold, PriorStatus, SlotDecision, decide};
pub use holds::HoldScope;
pub use rules::{AnomalyConfig, Baseline, DayTotals, Finding, HourTotals, Rule, evaluate, is_consistent};

use crate::ingest::time::{REPORTING_TIMEZONE, ReportingSlot};

// An hour is complete once its last second is behind the moment the payload was fetched. A pull made inside the hour
// sees a partial number, which can only be lower than the final one.
pub fn hour_complete(slot: ReportingSlot, fetched_at: DateTime<FixedOffset>) -> bool {
    let Some(start) = slot.date.and_hms_opt(u32::from(slot.hour), 0, 0) else {
        return false;
    };
    let Some(end) = REPORTING_TIMEZONE
        .from_local_datetime(&start)
        .single()
        .map(|start| start + chrono::Duration::hours(1))
    else {
        return false;
    };
    end <= fetched_at
}

pub struct Assessment<'a> {
    pub config: &'a AnomalyConfig,
    pub scope: HoldScope<'a>,
    pub batch_id: Uuid,
    pub fetched_at: DateTime<FixedOffset>,
}

// What to do with the slots of a staged batch. A slot missing from the result has nothing to decide: no finding and no
// earlier hold, so its rows are written as usual. The staged rows of the batch (table stg_fact_delivery_hourly) are
// what gets judged, merged with the rows of the same hour that the batch does not carry.
pub async fn assess(
    conn: &mut PgConnection,
    assessment: &Assessment<'_>,
    slots: &[ReportingSlot],
) -> Result<HashMap<ReportingSlot, SlotDecision>, sqlx::Error> {
    let config = assessment.config;
    let totals = history::load_applied_totals(conn, assessment.batch_id, assessment.scope.ad_account_id).await?;
    let judged: Vec<ReportingSlot> = slots.iter().copied().filter(|slot| totals.contains_key(slot)).collect();
    let past = history::load_history(
        conn,
        assessment.scope.source,
        assessment.scope.ad_account_id,
        &judged,
        config.history_days,
    )
    .await?;
    let prior = holds::load_prior(conn, assessment.scope, slots).await?;

    let mut decisions = HashMap::new();
    for slot in slots {
        let findings = match (totals.get(slot), past.get(slot)) {
            (Some(observed), Some(days)) => match Baseline::from_days(days, config.min_history_days) {
                Some(baseline) => evaluate(config, observed, &baseline, hour_complete(*slot, assessment.fetched_at)),
                None => Vec::new(),
            },
            _ => Vec::new(),
        };
        let earlier = prior.get(slot).map(Vec::as_slice).unwrap_or_default();
        let decision = decide(config, &findings, earlier);
        // A finding counts even when it does not hold the hour (ANOMALY_BLOCKING off): it still opens an alert and
        // marks the hour suspect.
        if decision.hold || !decision.create.is_empty() || !decision.refresh.is_empty() || !decision.release.is_empty()
        {
            decisions.insert(*slot, decision);
        }
    }
    Ok(decisions)
}

// Stores the outcome of `assess`. Runs after the watermark rows of the slots exist, because a hold points at one.
pub async fn record(
    conn: &mut PgConnection,
    scope: HoldScope<'_>,
    decisions: &HashMap<ReportingSlot, SlotDecision>,
) -> Result<(), sqlx::Error> {
    let mut released: Vec<Uuid> = Vec::new();
    for (slot, decision) in decisions {
        for finding in &decision.create {
            holds::create_hold(conn, scope, *slot, finding).await?;
        }
        for (id, finding) in &decision.refresh {
            holds::refresh_hold(conn, *id, finding).await?;
        }
        released.extend(decision.release.iter().copied());
    }
    holds::release_holds(conn, &released).await
}
