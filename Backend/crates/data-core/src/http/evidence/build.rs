use std::collections::HashSet;
use std::error::Error;
use std::fmt;

use contracts::common_v1::{self, EvidenceId, GateCode, Os as ContractOs, Sha256 as Sha256Text};
use contracts::evidence_pack_v1::{EvidencePack, Fact, FactStat, GateResult, Insight};
use contracts::{ConstraintError, List};
use rust_decimal::Decimal;
use serde_json::Value;

use super::canonical::{canonical_json, sha256_hex};
use super::request::{EvidenceRequest, GateInputsRequest, InsightRequest, InsightStatus, MetricRequest};
use crate::eval::label::{Gate, GateInputs, GateResults, GateThresholds, ThresholdsError, check_gates};
use crate::eval::score::Os;
use crate::metrics::{Derived, Reading, acceleration, velocity};

// Spec 12 and ADR 0005: a pack is about 1 to 3k tokens.
pub const MAX_PACK_TOKENS: usize = 3_000;
pub const MAX_INSIGHTS: usize = 5;
const MAX_DAILY_POINTS: usize = 400;
const MAX_FACTS: usize = 60;
const PLACEHOLDER_HASH: &str = "0000000000000000000000000000000000000000000000000000000000000000";

#[derive(Debug)]
pub enum BuildError {
    NoMetrics,
    TooManyMetrics(usize),
    DuplicateMetric(&'static str),
    WindowOutOfOrder,
    SeriesTooLong(&'static str),
    BadNumber(String),
    Thresholds(ThresholdsError),
    Contract(ConstraintError),
}

impl fmt::Display for BuildError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoMetrics => write!(f, "metrics must hold at least one metric"),
            Self::TooManyMetrics(count) => {
                write!(f, "{count} metrics do not fit the {MAX_FACTS} facts a pack may hold")
            }
            Self::DuplicateMetric(name) => write!(f, "metric {name} is listed twice"),
            Self::WindowOutOfOrder => write!(f, "window.from must not be after window.to"),
            Self::SeriesTooLong(name) => write!(f, "daily series of {name} is longer than {MAX_DAILY_POINTS} days"),
            Self::BadNumber(text) => write!(f, "{text} is not a number this service can handle"),
            Self::Thresholds(error) => write!(f, "thresholds: {error}"),
            Self::Contract(error) => write!(f, "pack breaks the evidence-pack contract: {error}"),
        }
    }
}

impl Error for BuildError {}

impl From<ConstraintError> for BuildError {
    fn from(error: ConstraintError) -> Self {
        Self::Contract(error)
    }
}

impl From<ThresholdsError> for BuildError {
    fn from(error: ThresholdsError) -> Self {
        Self::Thresholds(error)
    }
}

// Roughly four characters per token for the compact JSON the model reads; the pack is ASCII only.
pub fn estimate_tokens(text: &str) -> usize {
    text.len().div_ceil(4)
}

pub fn build_pack(request: &EvidenceRequest) -> Result<EvidencePack, BuildError> {
    build_pack_within(request, MAX_PACK_TOKENS)
}

// Builds the pack, then makes it fit `max_tokens`. When it is too big the cuts go in this order, and Gate results are
// never cut:
//   1. Insights, the weakest Lift first.
//   2. The velocity and acceleration facts, the last listed first. The main value facts stay.
pub fn build_pack_within(request: &EvidenceRequest, max_tokens: usize) -> Result<EvidencePack, BuildError> {
    if request.window.from.as_str() > request.window.to.as_str() {
        return Err(BuildError::WindowOutOfOrder);
    }
    let mut facts = fact_drafts(request)?;
    // The contract caps a pack at 60 facts: past that, trend facts go the same way the size cut takes them.
    while facts.len() > MAX_FACTS {
        match facts.iter().rposition(|fact| fact.stat != FactStat::Value) {
            Some(index) => {
                facts.remove(index);
            }
            None => return Err(BuildError::TooManyMetrics(facts.len())),
        }
    }
    let gates = gate_drafts(request)?;
    let mut insights = pick_insights(&request.insights)?;
    loop {
        let pack = assemble(request, &facts, &gates, &insights)?;
        if estimate_tokens(&serde_json::to_string(&pack).unwrap_or_default()) <= max_tokens {
            return Ok(pack);
        }
        if insights.pop().is_some() {
            continue;
        }
        match facts.iter().rposition(|fact| fact.stat != FactStat::Value) {
            Some(index) => {
                facts.remove(index);
            }
            None => return Ok(pack),
        }
    }
}

fn assemble(
    request: &EvidenceRequest,
    facts: &[Fact],
    gates: &[GateResult],
    insights: &[Insight],
) -> Result<EvidencePack, BuildError> {
    let mut next = 0usize;
    let mut next_id = || -> Result<EvidenceId, ConstraintError> {
        next += 1;
        EvidenceId::try_from(format!("E{next}"))
    };
    let mut numbered_facts = Vec::with_capacity(facts.len());
    for fact in facts {
        numbered_facts.push(Fact {
            id: next_id()?,
            ..fact.clone()
        });
    }
    let mut numbered_gates = Vec::with_capacity(gates.len());
    for gate in gates {
        numbered_gates.push(GateResult {
            id: next_id()?,
            ..gate.clone()
        });
    }
    let mut numbered_insights = Vec::with_capacity(insights.len());
    for insight in insights {
        numbered_insights.push(Insight {
            id: next_id()?,
            ..insight.clone()
        });
    }
    let mut pack = EvidencePack {
        schema_version: 1.try_into()?,
        evidence_pack_hash: Sha256Text::try_from(PLACEHOLDER_HASH.to_owned())?,
        evaluation_id: request.evaluation_id.clone(),
        formula_version_id: request.formula_version_id.clone(),
        generated_at: request.generated_at.clone(),
        subject: request.subject.clone(),
        facts: List::try_from(numbered_facts)?,
        gates: List::try_from(numbered_gates)?,
        insights: List::try_from(numbered_insights)?,
    };
    pack.evidence_pack_hash = Sha256Text::try_from(hash_of(&pack))?;
    Ok(pack)
}

// SHA-256 of the canonical pack without its evidence_pack_hash field (contract evidence-pack.v1).
pub fn hash_of(pack: &EvidencePack) -> String {
    let mut value = serde_json::to_value(pack).unwrap_or(Value::Null);
    if let Value::Object(map) = &mut value {
        map.remove("evidence_pack_hash");
    }
    sha256_hex(&canonical_json(&value))
}

fn parse_decimal(text: &str) -> Result<Decimal, BuildError> {
    text.parse::<Decimal>()
        .map_err(|_| BuildError::BadNumber(text.to_owned()))
}

// Plain decimal text without trailing zeros, so 3120.4500 and 3120.45 are the same fact to the hash.
fn decimal_text(value: Decimal) -> Result<common_v1::Decimal, BuildError> {
    Ok(common_v1::Decimal::try_from(value.normalize().to_string())?)
}

fn optional_decimal_text(value: Option<Decimal>) -> Result<Option<common_v1::Decimal>, BuildError> {
    value.map(decimal_text).transpose()
}

fn percent_text(value: &common_v1::Percent) -> Result<common_v1::Percent, BuildError> {
    let parsed = parse_decimal(value.as_str())?;
    Ok(common_v1::Percent::try_from(parsed.normalize().to_string())?)
}

fn fact_drafts(request: &EvidenceRequest) -> Result<Vec<Fact>, BuildError> {
    if request.metrics.is_empty() {
        return Err(BuildError::NoMetrics);
    }
    let mut seen = HashSet::new();
    let mut facts = Vec::new();
    for metric in &request.metrics {
        if !seen.insert(metric.metric.as_str()) {
            return Err(BuildError::DuplicateMetric(metric.metric.as_str()));
        }
        facts.extend(metric_facts(request, metric)?);
    }
    Ok(facts)
}

fn metric_facts(request: &EvidenceRequest, metric: &MetricRequest) -> Result<Vec<Fact>, BuildError> {
    let value = metric
        .value
        .as_ref()
        .map(|text| parse_decimal(text.as_str()))
        .transpose()?;
    let mut facts = vec![fact_of(request, metric, FactStat::Value, value)?];
    if metric.daily.len() > MAX_DAILY_POINTS {
        return Err(BuildError::SeriesTooLong(metric.metric.as_str()));
    }
    let mut series = Vec::with_capacity(metric.daily.len());
    for point in &metric.daily {
        series.push(match point {
            Some(text) => Derived::Value(parse_decimal(text.as_str())?),
            None => Derived::None,
        });
    }
    let trends = [
        (FactStat::Velocity, velocity(&series)),
        (FactStat::Acceleration, acceleration(&series)),
    ];
    for (stat, changes) in trends {
        if let Some(latest) = changes.last().and_then(|change| change.value()) {
            facts.push(fact_of(request, metric, stat, Some(latest))?);
        }
    }
    Ok(facts)
}

// Only the plain value carries the peer percentile: it ranks the value over the window, not its daily change.
fn fact_of(
    request: &EvidenceRequest,
    metric: &MetricRequest,
    stat: FactStat,
    value: Option<Decimal>,
) -> Result<Fact, BuildError> {
    let peer_percentile = match (&metric.peer_percentile, stat) {
        (Some(percent), FactStat::Value) => Some(percent_text(percent)?),
        _ => None,
    };
    Ok(Fact {
        id: EvidenceId::try_from("E1".to_owned())?,
        metric: metric.metric,
        stat,
        value: optional_decimal_text(value)?,
        unit: metric.unit,
        peer_percentile,
        cohort_age: metric.cohort_age,
        window: request.window.clone(),
    })
}

fn gate_code(gate: Gate) -> GateCode {
    match gate {
        Gate::Days => GateCode::G1,
        Gate::Spend => GateCode::G2,
        Gate::Installs => GateCode::G3,
        Gate::Trust => GateCode::G4,
        Gate::Stability => GateCode::G5,
    }
}

fn derived_of(value: &Option<common_v1::Percent>) -> Result<Derived, BuildError> {
    Ok(match value {
        Some(text) => Derived::Value(parse_decimal(text.as_str())?),
        None => Derived::Pending,
    })
}

fn reading_of(value: &Option<common_v1::Decimal>) -> Result<Reading, BuildError> {
    Ok(match value {
        Some(text) => Reading::Known(parse_decimal(text.as_str())?),
        None => Reading::Pending,
    })
}

struct Observation {
    observed: Option<Decimal>,
    threshold: Decimal,
}

// What the pack shows next to each Gate. G4 has two parts: it shows Data Trust unless Data Trust passes and Coverage is
// what failed, so a failed G4 always shows the number that failed.
fn observations(thresholds: &GateThresholds, inputs: &GateInputs, results: &GateResults) -> [Observation; 5] {
    let data_trust_ok = inputs
        .data_trust
        .value()
        .is_some_and(|value| value >= thresholds.min_data_trust);
    let trust = if !results.trust && data_trust_ok && !inputs.has_pending {
        Observation {
            observed: inputs.coverage.value(),
            threshold: thresholds.min_coverage,
        }
    } else {
        Observation {
            observed: inputs.data_trust.value(),
            threshold: thresholds.min_data_trust,
        }
    };
    let known = |reading: Reading| match reading {
        Reading::Known(value) => Some(value),
        Reading::Pending => None,
    };
    [
        Observation {
            observed: Some(Decimal::from(inputs.active_days)),
            threshold: Decimal::from(thresholds.min_days),
        },
        Observation {
            observed: known(inputs.spend_usd),
            threshold: thresholds.min_spend_usd,
        },
        Observation {
            observed: known(inputs.installs),
            threshold: thresholds.min_installs,
        },
        trust,
        Observation {
            observed: inputs.good_time_ratio.value(),
            threshold: thresholds.min_good_time_ratio,
        },
    ]
}

fn gate_inputs(request: &GateInputsRequest) -> Result<GateInputs, BuildError> {
    Ok(GateInputs {
        active_days: request.active_days,
        spend_usd: reading_of(&request.spend_usd)?,
        installs: reading_of(&request.installs)?,
        coverage: derived_of(&request.coverage)?,
        data_trust: derived_of(&request.data_trust)?,
        has_pending: request.has_pending,
        good_time_ratio: derived_of(&request.good_time_ratio)?,
    })
}

fn gate_drafts(request: &EvidenceRequest) -> Result<Vec<GateResult>, BuildError> {
    let os = match request.subject.os {
        ContractOs::Android => Os::Android,
        ContractOs::Ios => Os::Ios,
    };
    let defaults = GateThresholds::spec_default(os, request.monetization.is_subscription());
    let thresholds = GateThresholds::from_json(&request.thresholds, os, &defaults)?;
    let inputs = gate_inputs(&request.gate_inputs)?;
    let results = check_gates(&thresholds, &inputs);
    let mut gates = Vec::with_capacity(5);
    for (gate, seen) in Gate::ALL.into_iter().zip(observations(&thresholds, &inputs, &results)) {
        gates.push(GateResult {
            id: EvidenceId::try_from("E1".to_owned())?,
            gate: gate_code(gate),
            passed: results.passed(gate),
            observed: optional_decimal_text(seen.observed)?,
            threshold: decimal_text(seen.threshold)?,
        });
    }
    Ok(gates)
}

// At most five confirmed Insights, strongest Lift first, so that cutting from the end drops the weakest.
fn pick_insights(candidates: &[InsightRequest]) -> Result<Vec<Insight>, BuildError> {
    let mut ranked = Vec::new();
    let mut seen = HashSet::new();
    for candidate in candidates
        .iter()
        .filter(|candidate| candidate.status == InsightStatus::Confirmed)
    {
        if !seen.insert(candidate.insight_id.as_str()) {
            continue;
        }
        ranked.push((parse_decimal(candidate.lift.as_str())?, candidate));
    }
    ranked.sort_by(|(left, a), (right, b)| {
        right
            .cmp(left)
            .then_with(|| a.insight_id.as_str().cmp(b.insight_id.as_str()))
    });
    ranked
        .into_iter()
        .take(MAX_INSIGHTS)
        .map(|(lift, candidate)| {
            Ok(Insight {
                id: EvidenceId::try_from("E1".to_owned())?,
                insight_id: candidate.insight_id.clone(),
                attribute: candidate.attribute,
                value: candidate.value.clone(),
                basis: candidate.basis,
                lift: decimal_text(lift)?,
                ci_low: decimal_text(parse_decimal(candidate.ci_low.as_str())?)?,
                ci_high: decimal_text(parse_decimal(candidate.ci_high.as_str())?)?,
                with_n: candidate.with_n,
                without_n: candidate.without_n,
            })
        })
        .collect()
}
