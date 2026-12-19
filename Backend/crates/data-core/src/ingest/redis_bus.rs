use std::collections::BTreeMap;
use std::time::Duration;

use async_trait::async_trait;
use redis::aio::ConnectionManager;
use redis::streams::{
    StreamAutoClaimOptions, StreamAutoClaimReply, StreamId, StreamPendingCountReply, StreamReadOptions, StreamReadReply,
};
use redis::{AsyncCommands, Value};

use super::bus::{BusError, DeadLetter, PAYLOAD_FIELD, StreamBus, StreamEntry};

const DEAD_LETTER_MAX_LEN: usize = 100_000;
const DEAD_LETTER_PAYLOAD_CAP: usize = 64 * 1024;
const FIRST_ENTRY_ID: &str = "0-0";

pub struct RedisStreamBus {
    connection: ConnectionManager,
    stream: String,
    group: String,
    consumer: String,
    dead_letter_stream: String,
    transient_key: String,
}

fn bus_error(err: redis::RedisError) -> BusError {
    BusError(err.to_string())
}

impl RedisStreamBus {
    pub async fn connect(
        url: &str,
        stream: &str,
        group: &str,
        consumer: &str,
        dead_letter_stream: &str,
        block: Duration,
    ) -> Result<Self, BusError> {
        let client = redis::Client::open(url).map_err(bus_error)?;
        // A blocking XREADGROUP legitimately outlasts the default 500 ms response timeout.
        let config = redis::aio::ConnectionManagerConfig::new()
            .set_response_timeout(Some(block + Duration::from_secs(10)))
            .set_connection_timeout(Some(Duration::from_secs(10)));
        let connection = client
            .get_connection_manager_with_config(config)
            .await
            .map_err(bus_error)?;
        Ok(Self {
            connection,
            stream: stream.to_owned(),
            group: group.to_owned(),
            consumer: consumer.to_owned(),
            dead_letter_stream: dead_letter_stream.to_owned(),
            transient_key: format!("{stream}.transient"),
        })
    }

    fn convert(&self, id: StreamId, delivery_count: u32) -> StreamEntry {
        let fields: BTreeMap<String, String> = id
            .map
            .into_iter()
            .map(|(name, value)| {
                let text = match value {
                    Value::BulkString(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
                    Value::SimpleString(text) => text,
                    Value::Int(number) => number.to_string(),
                    other => format!("{other:?}"),
                };
                (name, text)
            })
            .collect();
        StreamEntry {
            id: id.id,
            fields,
            delivery_count,
        }
    }

    async fn delivery_counts(&self, ids: &[StreamId]) -> Result<BTreeMap<String, u32>, BusError> {
        let mut connection = self.connection.clone();
        let mut counts = BTreeMap::new();
        for id in ids {
            let reply: StreamPendingCountReply = connection
                .xpending_count(&self.stream, &self.group, &id.id, &id.id, 1)
                .await
                .map_err(bus_error)?;
            if let Some(pending) = reply.ids.first() {
                counts.insert(
                    id.id.clone(),
                    u32::try_from(pending.times_delivered).unwrap_or(u32::MAX),
                );
            }
        }
        Ok(counts)
    }
}

#[async_trait]
impl StreamBus for RedisStreamBus {
    async fn ensure_group(&self) -> Result<(), BusError> {
        let mut connection = self.connection.clone();
        let created: redis::RedisResult<()> = connection.xgroup_create_mkstream(&self.stream, &self.group, "0").await;
        match created {
            Ok(()) => Ok(()),
            Err(err) if err.code() == Some("BUSYGROUP") => Ok(()),
            Err(err) => Err(bus_error(err)),
        }
    }

    async fn read_new(&self, count: usize, block: Duration) -> Result<Vec<StreamEntry>, BusError> {
        let mut connection = self.connection.clone();
        let options = StreamReadOptions::default()
            .group(&self.group, &self.consumer)
            .count(count)
            .block(block.as_millis() as usize);
        let reply: Option<StreamReadReply> = connection
            .xread_options(&[&self.stream], &[">"], &options)
            .await
            .map_err(bus_error)?;
        let ids = reply
            .map(|reply| reply.keys.into_iter().flat_map(|key| key.ids).collect::<Vec<_>>())
            .unwrap_or_default();
        Ok(ids.into_iter().map(|id| self.convert(id, 1)).collect())
    }

    async fn claim_idle(&self, min_idle: Duration, count: usize) -> Result<Vec<StreamEntry>, BusError> {
        let mut connection = self.connection.clone();
        let reply: StreamAutoClaimReply = connection
            .xautoclaim_options(
                &self.stream,
                &self.group,
                &self.consumer,
                min_idle.as_millis() as usize,
                FIRST_ENTRY_ID,
                StreamAutoClaimOptions::default().count(count),
            )
            .await
            .map_err(bus_error)?;
        if reply.claimed.is_empty() {
            return Ok(Vec::new());
        }
        let counts = self.delivery_counts(&reply.claimed).await?;
        Ok(reply
            .claimed
            .into_iter()
            .map(|id| {
                let delivery_count = counts.get(&id.id).copied().unwrap_or(2);
                self.convert(id, delivery_count)
            })
            .collect())
    }

    async fn ack(&self, id: &str) -> Result<(), BusError> {
        let mut connection = self.connection.clone();
        let mut pipeline = redis::pipe();
        pipeline
            .atomic()
            .cmd("XACK")
            .arg(&self.stream)
            .arg(&self.group)
            .arg(id)
            .ignore()
            .cmd("HDEL")
            .arg(&self.transient_key)
            .arg(id)
            .ignore();
        let _: () = pipeline.query_async(&mut connection).await.map_err(bus_error)?;
        Ok(())
    }

    async fn transient_failures(&self, id: &str) -> Result<u32, BusError> {
        let mut connection = self.connection.clone();
        let count: Option<u32> = connection.hget(&self.transient_key, id).await.map_err(bus_error)?;
        Ok(count.unwrap_or(0))
    }

    async fn record_transient_failure(&self, id: &str) -> Result<u32, BusError> {
        let mut connection = self.connection.clone();
        let total: u32 = connection
            .hincr(&self.transient_key, id, 1_u32)
            .await
            .map_err(bus_error)?;
        Ok(total)
    }

    async fn dead_letter(&self, entry: &StreamEntry, letter: &DeadLetter) -> Result<(), BusError> {
        let mut connection = self.connection.clone();
        let payload = match entry.payload() {
            Some(payload) => truncate(payload, DEAD_LETTER_PAYLOAD_CAP),
            None => truncate(
                &serde_json::to_string(&entry.fields).unwrap_or_default(),
                DEAD_LETTER_PAYLOAD_CAP,
            ),
        };
        let mut add = redis::cmd("XADD");
        add.arg(&self.dead_letter_stream)
            .arg("MAXLEN")
            .arg("~")
            .arg(DEAD_LETTER_MAX_LEN)
            .arg("*")
            .arg("original_id")
            .arg(&entry.id)
            .arg("stream")
            .arg(&self.stream)
            .arg("group")
            .arg(&self.group)
            .arg("reason")
            .arg(letter.code)
            .arg("detail")
            .arg(&letter.detail)
            .arg("delivery_count")
            .arg(letter.delivery_count)
            .arg("failed_at")
            .arg(chrono::Utc::now().to_rfc3339())
            .arg("issue_total")
            .arg(letter.issue_total)
            .arg(PAYLOAD_FIELD)
            .arg(payload);
        if let Some(issues) = &letter.issues_json {
            add.arg("issues").arg(issues);
        }
        let mut ack = redis::cmd("XACK");
        ack.arg(&self.stream).arg(&self.group).arg(&entry.id);
        let mut forget = redis::cmd("HDEL");
        forget.arg(&self.transient_key).arg(&entry.id);
        let mut pipeline = redis::pipe();
        pipeline
            .atomic()
            .add_command(add)
            .ignore()
            .add_command(ack)
            .ignore()
            .add_command(forget)
            .ignore();
        let _: () = pipeline.query_async(&mut connection).await.map_err(bus_error)?;
        Ok(())
    }
}

fn truncate(text: &str, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text.to_owned();
    }
    let mut end = max_bytes;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}
