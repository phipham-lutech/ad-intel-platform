use contracts::common_v1::{
    AttributeValue, CohortAge, Count, CreativeAttribute, DateRange, Decimal, Percent, Timestamp, Uuid,
};
use contracts::evidence_pack_v1::{FactMetric, FactUnit, InsightBasis, Subject};
use serde::{Deserialize, Deserializer};
use serde_json::Value;

// Body of POST /internal/evidence-pack. It carries everything the pack is built from and nothing else: there is no
// field for a Label, an operator opinion or a person, and unknown fields are rejected, so none can slip in.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvidenceRequest {
    pub evaluation_id: Uuid,
    pub formula_version_id: Uuid,
    // Supplied by the caller (the Evaluation's creation time) so the same input always gives the same hash.
    pub generated_at: Timestamp,
    pub subject: Subject,
    // The Evaluation window the metric values were measured over.
    pub window: DateRange,
    // apps.monetization of the subject's App. A subscription App waits 10 days for G1 by default, as on iOS.
    pub monetization: Monetization,
    // formula_versions.thresholds of the Evaluation's Formula Version.
    pub thresholds: Value,
    pub gate_inputs: GateInputsRequest,
    pub metrics: Vec<MetricRequest>,
    #[serde(default)]
    pub insights: Vec<InsightRequest>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Monetization {
    Iaa,
    Iap,
    Sub,
    Hybrid,
}

impl Monetization {
    pub fn is_subscription(self) -> bool {
        self == Self::Sub
    }
}

fn explicit_null<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer)
}

// What the five Gates read. null means Pending or undefined, which never passes a Gate.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GateInputsRequest {
    pub active_days: u32,
    #[serde(deserialize_with = "explicit_null")]
    pub spend_usd: Option<Decimal>,
    #[serde(deserialize_with = "explicit_null")]
    pub installs: Option<Decimal>,
    #[serde(deserialize_with = "explicit_null")]
    pub coverage: Option<Percent>,
    #[serde(deserialize_with = "explicit_null")]
    pub data_trust: Option<Percent>,
    pub has_pending: bool,
    #[serde(deserialize_with = "explicit_null")]
    pub good_time_ratio: Option<Percent>,
}

// One main metric. `value` is the figure over the window; `daily` is the day by day series (oldest first, null for a
// day without data) the velocity and acceleration are taken from. Leave `daily` out to send no trend.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MetricRequest {
    pub metric: FactMetric,
    pub unit: FactUnit,
    #[serde(deserialize_with = "explicit_null")]
    pub value: Option<Decimal>,
    #[serde(default)]
    pub peer_percentile: Option<Percent>,
    #[serde(default)]
    pub cohort_age: Option<CohortAge>,
    #[serde(default)]
    pub daily: Vec<Option<Decimal>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InsightStatus {
    Proposed,
    Confirmed,
    Retired,
}

// A candidate Insight related to the subject. Only confirmed ones reach the pack.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InsightRequest {
    pub insight_id: Uuid,
    pub status: InsightStatus,
    pub attribute: CreativeAttribute,
    pub value: AttributeValue,
    pub basis: InsightBasis,
    pub lift: Decimal,
    pub ci_low: Decimal,
    pub ci_high: Decimal,
    pub with_n: Count,
    pub without_n: Count,
}
