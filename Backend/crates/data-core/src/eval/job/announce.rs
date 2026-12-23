use chrono::{DateTime, SecondsFormat, Utc};
use contracts::common_v1;
use contracts::events_v1::{EvaluationDailyCompletedType, Event};
use sha2::{Digest, Sha256};
use sqlx::types::Uuid;

use super::trigger::EvalTrigger;
use crate::ingest::bus::BusError;

// The same trigger always gives the same id, so a redelivered cohort batch announces an event its reader already knows.
fn event_id_of(trigger: &EvalTrigger) -> Uuid {
    let digest = Sha256::digest(format!("evaluation.daily-completed:{}", trigger.event_id));
    let mut bytes = [0u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes)
}

// `evaluation.daily-completed`: the Evaluation and the Lift of the trigger's day are stored (spec 8.2, AI-004).
pub fn daily_completed(trigger: &EvalTrigger, occurred_at: DateTime<Utc>) -> Result<Event, BusError> {
    let invalid = |err: contracts::ConstraintError| BusError(err.to_string());
    let app_ids = trigger
        .app_ids
        .iter()
        .map(|id| common_v1::Uuid::try_from(id.to_string()))
        .collect::<Result<Vec<_>, _>>()
        .map_err(invalid)?;
    Ok(Event::EvaluationDailyCompleted(
        contracts::events_v1::EvaluationDailyCompleted {
            schema_version: 1.try_into().map_err(invalid)?,
            r#type: EvaluationDailyCompletedType::EvaluationDailyCompleted,
            event_id: common_v1::Uuid::try_from(event_id_of(trigger).to_string()).map_err(invalid)?,
            occurred_at: common_v1::Timestamp::try_from(occurred_at.to_rfc3339_opts(SecondsFormat::Millis, true))
                .map_err(invalid)?,
            eval_date: common_v1::CalendarDate::try_from(trigger.eval_date.to_string()).map_err(invalid)?,
            app_ids: app_ids.try_into().map_err(invalid)?,
        },
    ))
}

#[cfg(test)]
mod tests {
    use chrono::{NaiveDate, TimeZone};

    use super::*;

    fn trigger(event_id: &str) -> EvalTrigger {
        EvalTrigger {
            event_id: event_id.to_owned(),
            eval_date: NaiveDate::from_ymd_opt(2026, 12, 15).unwrap(),
            as_of: Utc.with_ymd_and_hms(2026, 12, 14, 20, 0, 0).unwrap(),
            app_ids: vec![Uuid::from_u128(0xa1)],
        }
    }

    fn json(event_id: &str) -> serde_json::Value {
        let at = Utc.with_ymd_and_hms(2026, 12, 14, 20, 5, 0).unwrap();
        serde_json::to_value(daily_completed(&trigger(event_id), at).unwrap()).unwrap()
    }

    #[test]
    fn the_event_names_the_evaluated_day_and_apps_and_matches_the_contract() {
        let event = json("e1");

        assert_eq!(event["type"], "evaluation.daily-completed");
        assert_eq!(event["eval_date"], "2026-12-15");
        assert_eq!(event["occurred_at"], "2026-12-14T20:05:00.000Z");
        assert_eq!(event["app_ids"][0], "00000000-0000-0000-0000-0000000000a1");
        assert!(serde_json::from_value::<Event>(event).is_ok());
    }

    #[test]
    fn the_event_id_follows_the_trigger() {
        assert_eq!(json("e1")["event_id"], json("e1")["event_id"]);
        assert_ne!(json("e1")["event_id"], json("e2")["event_id"]);
    }
}
