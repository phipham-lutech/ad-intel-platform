use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::measure::Measured;
use super::trust::TrustBasis;
use super::window::EvalWindow;
use crate::eval::label::{DailyPoint, Label};
use crate::eval::score::{PeerGroupKey, SubjectMetrics};
use crate::metrics::{Derived, Reading};
use rust_decimal::Decimal;

fn number(value: Decimal) -> Value {
    Value::String(value.normalize().to_string())
}

fn derived(value: Derived) -> Value {
    match value {
        Derived::Value(value) => number(value),
        Derived::Pending => Value::String("pending".to_owned()),
        Derived::None => Value::Null,
    }
}

fn reading(value: Reading) -> Value {
    match value {
        Reading::Known(value) => number(value),
        Reading::Pending => Value::String("pending".to_owned()),
    }
}

fn metrics(metrics: &SubjectMetrics) -> Value {
    json!({
        "roas": derived(metrics.roas),
        "cpi": derived(metrics.cpi),
        "ipm": derived(metrics.ipm),
        "retention": derived(metrics.retention),
        "platform_cpi": derived(metrics.platform_cpi),
        "link_ctr": derived(metrics.link_ctr),
        "hook_rate": derived(metrics.hook_rate),
        "ct_cvr": derived(metrics.ct_cvr),
        "stability": derived(metrics.stability),
    })
}

fn daily(points: &[DailyPoint]) -> Value {
    Value::Array(
        points
            .iter()
            .map(|point| {
                json!({
                    "roas": derived(point.roas),
                    "ipm": derived(point.ipm),
                    "spend_usd": reading(point.spend_usd),
                })
            })
            .collect(),
    )
}

fn trust(basis: &TrustBasis) -> Value {
    let inputs = &basis.inputs;
    json!({
        "ok_hours": inputs.ok_hours,
        "expected_hours": inputs.expected_hours,
        "tier": format!("{:?}", inputs.tier),
        "last_synced_at": basis.last_synced_at.map(|at| at.to_rfc3339()),
        "last_sync_age_seconds": inputs.last_sync_age.as_secs(),
        "spend_window_usd": number(inputs.spend_window_usd),
        "revisions": inputs.revisions.iter().map(|revision| json!({
            "old": number(revision.old_spend_usd),
            "new": number(revision.new_spend_usd),
        })).collect::<Vec<_>>(),
    })
}

pub struct HashParts<'a> {
    pub formula_version_id: &'a str,
    pub weights: &'a Value,
    pub thresholds: &'a Value,
    pub key: &'a PeerGroupKey,
    pub window: &'a EvalWindow,
    pub measured: &'a Measured,
    pub trust: &'a TrustBasis,
    pub past_scores: &'a [Option<Decimal>],
    pub previous_label: Option<Label>,
}

// SHA-256 over everything the Evaluation of one subject was computed from: the Formula Version with its weights
// and thresholds, the Peer Group key, the window, the measured figures, the Data Trust inputs (with the age of the last
// sync at the instant of the run, which sets Freshness), the earlier Scores of the Good Time Ratio and the previous
// Label. The same inputs give the same hash, so a changed hash on a re-run means the data under the Evaluation moved.
// serde_json writes object keys in sorted order, which fixes the byte layout.
pub fn inputs_hash(parts: &HashParts<'_>) -> String {
    let mut root = Map::new();
    root.insert("formula_version_id".to_owned(), json!(parts.formula_version_id));
    root.insert("weights".to_owned(), parts.weights.clone());
    root.insert("thresholds".to_owned(), parts.thresholds.clone());
    root.insert("peer_group_key".to_owned(), json!(parts.key.to_string()));
    root.insert(
        "window".to_owned(),
        json!({
            "eval_date": parts.window.eval_date.to_string(),
            "start": parts.window.window_start().to_string(),
            "end": parts.window.window_end().to_string(),
            "lookback_start": parts.window.lookback_start().to_string(),
        }),
    );
    root.insert("platform_only".to_owned(), json!(parts.measured.platform_only));
    root.insert("metrics".to_owned(), metrics(&parts.measured.metrics));
    root.insert(
        "gates".to_owned(),
        json!({
            "active_days": parts.measured.gates.active_days,
            "spend_usd": reading(parts.measured.gates.spend_usd),
            "installs": reading(parts.measured.gates.installs),
        }),
    );
    root.insert("daily".to_owned(), daily(&parts.measured.daily));
    root.insert("trust".to_owned(), trust(parts.trust));
    root.insert(
        "past_scores".to_owned(),
        Value::Array(
            parts
                .past_scores
                .iter()
                .map(|score| score.map_or(Value::Null, number))
                .collect(),
        ),
    );
    root.insert(
        "previous_label".to_owned(),
        json!(parts.previous_label.map(Label::as_str)),
    );
    let text = Value::Object(root).to_string();
    let digest = Sha256::digest(text.as_bytes());
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}
