use std::time::Duration;

use prometheus::{Encoder, Histogram, HistogramOpts, IntCounterVec, Opts, Registry, TextEncoder};

use crate::ingest::consumer::TickStats;

pub const COST_EXPORT_PATH: &str = "/api/export/cost";
pub const COST_EXPORT_DURATION: &str = "adintel_cost_export_duration_seconds";
pub const INGEST_MESSAGES: &str = "adintel_data_core_ingest_messages_total";
pub const CONTENT_TYPE: &str = "text/plain; version=0.0.4; charset=utf-8";

// The Cost Export target is p95 under 50ms (5ms when read from rollups), so the buckets are dense below 100ms.
const COST_EXPORT_BUCKETS: [f64; 12] = [0.001, 0.002, 0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 1.0, 2.5];

pub struct Metrics {
    registry: Registry,
    cost_export: Histogram,
    ingest_messages: IntCounterVec,
    token: Option<String>,
}

impl Metrics {
    pub fn new(token: Option<String>) -> Self {
        let registry = Registry::new_custom(None, Some([("service".to_owned(), "data-core".to_owned())].into()))
            .expect("static registry labels");
        let cost_export = Histogram::with_opts(
            HistogramOpts::new(
                COST_EXPORT_DURATION,
                "Cost Export request duration in seconds, the source of the p95 objective",
            )
            .buckets(COST_EXPORT_BUCKETS.to_vec()),
        )
        .expect("static histogram");
        let ingest_messages = IntCounterVec::new(
            Opts::new(INGEST_MESSAGES, "Ingest stream messages handled, by outcome"),
            &["outcome"],
        )
        .expect("static counter");
        registry
            .register(Box::new(cost_export.clone()))
            .expect("register cost export histogram");
        registry
            .register(Box::new(ingest_messages.clone()))
            .expect("register ingest counter");
        for outcome in ["acked", "dead_lettered", "left_pending", "claimed"] {
            ingest_messages.with_label_values(&[outcome]).inc_by(0);
        }
        Self {
            registry,
            cost_export,
            ingest_messages,
            token,
        }
    }

    pub fn observe_cost_export(&self, elapsed: Duration) {
        self.cost_export.observe(elapsed.as_secs_f64());
    }

    pub fn record_tick(&self, stats: &TickStats) {
        let add = |outcome: &str, count: usize| {
            self.ingest_messages
                .with_label_values(&[outcome])
                .inc_by(u64::try_from(count).unwrap_or(u64::MAX));
        };
        add("acked", stats.acked);
        add("dead_lettered", stats.dead_lettered);
        add("left_pending", stats.left_pending);
        add("claimed", stats.claimed);
    }

    pub fn authorizes(&self, authorization: Option<&str>) -> bool {
        match &self.token {
            None => true,
            Some(expected) => authorization
                .and_then(|value| value.strip_prefix("Bearer "))
                .is_some_and(|presented| constant_time_eq(presented.as_bytes(), expected.as_bytes())),
        }
    }

    pub fn render(&self) -> Result<String, prometheus::Error> {
        let mut buffer = Vec::new();
        TextEncoder::new().encode(&self.registry.gather(), &mut buffer)?;
        String::from_utf8(buffer).map_err(|err| prometheus::Error::Msg(err.to_string()))
    }
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len() && left.iter().zip(right).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_every_data_core_metric_before_any_traffic() {
        let text = Metrics::new(None).render().unwrap();
        assert!(text.contains(&format!("{COST_EXPORT_DURATION}_count{{service=\"data-core\"}} 0")));
        assert!(text.contains(&format!(
            "{INGEST_MESSAGES}{{outcome=\"acked\",service=\"data-core\"}} 0"
        )));
    }

    #[test]
    fn records_cost_export_latency_and_ingest_outcomes() {
        let metrics = Metrics::new(None);
        metrics.observe_cost_export(Duration::from_millis(4));
        metrics.record_tick(&TickStats {
            claimed: 1,
            read: 3,
            acked: 2,
            dead_lettered: 1,
            left_pending: 0,
        });
        let text = metrics.render().unwrap();
        assert!(text.contains(&format!("{COST_EXPORT_DURATION}_count{{service=\"data-core\"}} 1")));
        assert!(text.contains(&format!(
            "{INGEST_MESSAGES}{{outcome=\"acked\",service=\"data-core\"}} 2"
        )));
        assert!(text.contains(&format!(
            "{INGEST_MESSAGES}{{outcome=\"dead_lettered\",service=\"data-core\"}} 1"
        )));
    }

    #[test]
    fn token_gate_accepts_only_the_exact_bearer_token() {
        let open = Metrics::new(None);
        assert!(open.authorizes(None));
        let guarded = Metrics::new(Some("scrape-token-value".to_owned()));
        assert!(!guarded.authorizes(None));
        assert!(!guarded.authorizes(Some("Bearer nope")));
        assert!(!guarded.authorizes(Some("scrape-token-value")));
        assert!(guarded.authorizes(Some("Bearer scrape-token-value")));
    }
}
