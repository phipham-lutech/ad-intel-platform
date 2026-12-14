use chrono::{DateTime, NaiveDate, Utc};
use contracts::events_v1::{CohortBatchCompleted, CohortBatchCompletedBatch, Event};
use sqlx::types::Uuid;

use crate::ingest::time::REPORTING_TIMEZONE;

// What a `cohort.batch.completed` event asks for: Evaluate these Apps on the Reporting Date the event happened on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EvalTrigger {
    pub event_id: String,
    pub eval_date: NaiveDate,
    pub as_of: DateTime<Utc>,
    pub app_ids: Vec<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TriggerError {
    BadTimestamp(String),
    BadUuid(String),
}

impl std::fmt::Display for TriggerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::BadTimestamp(value) => write!(f, "event has an unreadable occurred_at '{value}'"),
            Self::BadUuid(value) => write!(f, "event has an unreadable app id '{value}'"),
        }
    }
}

impl std::error::Error for TriggerError {}

// The Evaluation of a day follows the Cohort Maturity batch (spec 8.2, FR-EVA-02), so only a `cohort.batch.completed`
// of that kind triggers one. An hourly `mmp_hot` or a `backfill` batch would rewrite the day on partial data before the
// day's Cohort pull; every other event of the stream is None too. A redelivered event converges on the same rows,
// because the Evaluation of a day is written by upsert.
pub fn trigger_of(event: &Event) -> Result<Option<EvalTrigger>, TriggerError> {
    match event {
        Event::CohortBatchCompleted(batch) if batch.batch == CohortBatchCompletedBatch::CohortMaturity => {
            read(batch).map(Some)
        }
        _ => Ok(None),
    }
}

fn read(batch: &CohortBatchCompleted) -> Result<EvalTrigger, TriggerError> {
    let occurred = batch.occurred_at.to_string();
    let as_of = DateTime::parse_from_rfc3339(&occurred)
        .map_err(|_| TriggerError::BadTimestamp(occurred.clone()))?
        .with_timezone(&Utc);
    let app_ids = batch
        .app_ids
        .iter()
        .map(|id| {
            let text = id.to_string();
            text.parse::<Uuid>().map_err(|_| TriggerError::BadUuid(text))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(EvalTrigger {
        event_id: batch.event_id.to_string(),
        eval_date: as_of.with_timezone(&REPORTING_TIMEZONE).date_naive(),
        as_of,
        app_ids,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn event(value: serde_json::Value) -> Event {
        serde_json::from_value(value).unwrap()
    }

    fn cohort_batch(occurred_at: &str, batch: &str) -> Event {
        event(json!({
            "schema_version": 1,
            "type": "cohort.batch.completed",
            "event_id": "00000000-0000-0000-0000-0000000000e1",
            "occurred_at": occurred_at,
            "batch": batch,
            "install_dates": {"from": "2026-12-01", "to": "2026-12-13"},
            "app_ids": ["00000000-0000-0000-0000-0000000000a1", "00000000-0000-0000-0000-0000000000a2"],
        }))
    }

    #[test]
    fn a_cohort_batch_asks_for_the_evaluation_of_its_apps() {
        let trigger = trigger_of(&cohort_batch("2026-12-14T00:30:00.000Z", "cohort_maturity"))
            .unwrap()
            .unwrap();

        assert_eq!(trigger.event_id, "00000000-0000-0000-0000-0000000000e1");
        assert_eq!(trigger.app_ids.len(), 2);
        assert_eq!(trigger.app_ids[0], Uuid::from_u128(0xa1));
        assert_eq!(trigger.as_of.to_rfc3339(), "2026-12-14T00:30:00+00:00");
    }

    #[test]
    fn the_eval_date_is_the_reporting_date_of_the_event_not_its_utc_date() {
        // 20:00 UTC on the 14th is 03:00 UTC+7 on the 15th.
        let late = trigger_of(&cohort_batch("2026-12-14T20:00:00.000Z", "cohort_maturity"))
            .unwrap()
            .unwrap();
        let early = trigger_of(&cohort_batch("2026-12-14T16:59:59.000Z", "cohort_maturity"))
            .unwrap()
            .unwrap();

        assert_eq!(late.eval_date.to_string(), "2026-12-15");
        assert_eq!(early.eval_date.to_string(), "2026-12-14");
    }

    #[test]
    fn only_the_cohort_maturity_batch_triggers_an_evaluation() {
        for batch in ["mmp_hot", "backfill"] {
            assert_eq!(trigger_of(&cohort_batch("2026-12-14T20:00:00.000Z", batch)), Ok(None));
        }
    }

    #[test]
    fn other_events_do_not_trigger() {
        let released = event(json!({
            "schema_version": 1,
            "type": "mapping.changed",
            "event_id": "00000000-0000-0000-0000-0000000000e2",
            "occurred_at": "2026-12-14T20:00:00.000Z",
            "campaign_id": "00000000-0000-0000-0000-0000000000c1",
            "previous_app_id": null,
            "app_id": "00000000-0000-0000-0000-0000000000a1",
            "app_mapping_source": "platform",
        }));

        assert_eq!(trigger_of(&released), Ok(None));
    }
}
