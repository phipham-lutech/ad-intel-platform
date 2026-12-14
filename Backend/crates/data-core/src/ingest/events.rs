use std::sync::Mutex;

use async_trait::async_trait;
use chrono::{DateTime, SecondsFormat, Utc};
use contracts::common_v1;
use contracts::events_v1::{Event, MappingChanged, MappingChangedAppMappingSource, MappingChangedType};
use redis::aio::ConnectionManager;
use sqlx::types::Uuid;

use super::bus::{BusError, PAYLOAD_FIELD};

// Redis Stream every service announces domain events on (contract events.v1), one JSON event per entry.
pub const EVENTS_STREAM: &str = "events";

#[async_trait]
pub trait EventPublisher: Send + Sync {
    async fn publish(&self, event: &Event) -> Result<(), BusError>;
}

fn uuid(value: Uuid) -> Result<common_v1::Uuid, BusError> {
    common_v1::Uuid::try_from(value.to_string()).map_err(|err: contracts::ConstraintError| BusError(err.to_string()))
}

// `mapping.changed` for a Campaign whose App the Ad Platform moved (spec 7.5b): the rollup and the Cost Export cache
// of both Apps follow.
pub fn platform_mapping_changed(
    event_id: Uuid,
    occurred_at: DateTime<Utc>,
    campaign_id: Uuid,
    previous_app_id: Option<Uuid>,
    app_id: Option<Uuid>,
) -> Result<Event, BusError> {
    let invalid = |err: contracts::ConstraintError| BusError(err.to_string());
    Ok(Event::MappingChanged(MappingChanged {
        schema_version: 1.try_into().map_err(invalid)?,
        r#type: MappingChangedType::MappingChanged,
        event_id: uuid(event_id)?,
        occurred_at: common_v1::Timestamp::try_from(occurred_at.to_rfc3339_opts(SecondsFormat::Millis, true))
            .map_err(invalid)?,
        campaign_id: uuid(campaign_id)?,
        previous_app_id: previous_app_id.map(uuid).transpose()?,
        app_id: app_id.map(uuid).transpose()?,
        app_mapping_source: MappingChangedAppMappingSource::Platform,
    }))
}

pub struct RedisEventPublisher {
    connection: ConnectionManager,
    stream: String,
}

impl RedisEventPublisher {
    pub async fn connect(url: &str, stream: &str) -> Result<Self, BusError> {
        let client = redis::Client::open(url).map_err(|err| BusError(err.to_string()))?;
        let connection = client
            .get_connection_manager()
            .await
            .map_err(|err| BusError(err.to_string()))?;
        Ok(Self {
            connection,
            stream: stream.to_owned(),
        })
    }
}

#[async_trait]
impl EventPublisher for RedisEventPublisher {
    async fn publish(&self, event: &Event) -> Result<(), BusError> {
        let payload = serde_json::to_string(event).map_err(|err| BusError(err.to_string()))?;
        let mut connection = self.connection.clone();
        let _: String = redis::cmd("XADD")
            .arg(&self.stream)
            .arg("*")
            .arg(PAYLOAD_FIELD)
            .arg(payload)
            .query_async(&mut connection)
            .await
            .map_err(|err| BusError(err.to_string()))?;
        Ok(())
    }
}

// Keeps what was published, for tests and for a consumer run without Redis; `fail` makes every publish fail.
#[derive(Default)]
pub struct RecordingEvents {
    pub published: Mutex<Vec<Event>>,
    pub fail: Mutex<bool>,
}

#[async_trait]
impl EventPublisher for RecordingEvents {
    async fn publish(&self, event: &Event) -> Result<(), BusError> {
        if *self.fail.lock().map_err(|err| BusError(err.to_string()))? {
            return Err(BusError("events stream unavailable".to_owned()));
        }
        self.published
            .lock()
            .map_err(|err| BusError(err.to_string()))?
            .push(event.clone());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    #[test]
    fn a_platform_mapping_change_is_a_valid_mapping_changed_event() {
        let at = Utc.with_ymd_and_hms(2026, 12, 14, 3, 4, 5).unwrap();
        let event = platform_mapping_changed(
            Uuid::from_u128(1),
            at,
            Uuid::from_u128(2),
            None,
            Some(Uuid::from_u128(3)),
        )
        .unwrap();
        let json = serde_json::to_value(&event).unwrap();
        assert_eq!(json["type"], "mapping.changed");
        assert_eq!(json["schema_version"], 1);
        assert_eq!(json["occurred_at"], "2026-12-14T03:04:05.000Z");
        assert_eq!(json["campaign_id"], "00000000-0000-0000-0000-000000000002");
        assert_eq!(json["previous_app_id"], serde_json::Value::Null);
        assert_eq!(json["app_id"], "00000000-0000-0000-0000-000000000003");
        assert_eq!(json["app_mapping_source"], "platform");
        let parsed: Event = serde_json::from_value(json).unwrap();
        assert_eq!(parsed, event);
    }

    #[tokio::test]
    async fn a_failing_recorder_keeps_nothing() {
        let events = RecordingEvents::default();
        *events.fail.lock().unwrap() = true;
        let event = platform_mapping_changed(Uuid::from_u128(1), Utc::now(), Uuid::from_u128(2), None, None).unwrap();
        assert!(events.publish(&event).await.is_err());
        assert!(events.published.lock().unwrap().is_empty());
    }
}
