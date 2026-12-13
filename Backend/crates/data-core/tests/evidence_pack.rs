use axum::body::Body;
use axum::http::{Request, StatusCode};
use contracts::evidence_pack_v1::{EvidencePack, FactStat};
use data_core::http;
use data_core::http::evidence::{
    EvidenceRequest, build_pack, build_pack_within, canonical_json, estimate_tokens, hash_of, sha256_hex,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

fn uuid(n: u32) -> String {
    format!("00000000-0000-4000-8000-{n:012}")
}

fn insight(n: u32, lift: &str, status: &str) -> Value {
    json!({
        "insight_id": uuid(n),
        "status": status,
        "attribute": "hook_type",
        "value": format!("hook_{n}"),
        "basis": "mmp",
        "lift": lift,
        "ci_low": "1.1",
        "ci_high": "3.2",
        "with_n": 14,
        "without_n": 60
    })
}

fn request_json() -> Value {
    json!({
        "evaluation_id": uuid(1),
        "formula_version_id": uuid(2),
        "generated_at": "2026-12-13T03:10:00+07:00",
        "subject": {
            "level": "campaign",
            "subject_id": uuid(3),
            "app_id": uuid(4),
            "os": "android",
            "platform_code": "meta",
            "cohort_age": "d7",
            "eval_date": "2026-12-12",
            "platform_only": false
        },
        "window": {"from": "2026-11-29", "to": "2026-12-12"},
        "monetization": "iap",
        "thresholds": {},
        "gate_inputs": {
            "active_days": 12,
            "spend_usd": "3120.45",
            "installs": "812",
            "coverage": "96",
            "data_trust": "88",
            "has_pending": false,
            "good_time_ratio": "71"
        },
        "metrics": [
            {"metric": "spend_usd", "unit": "usd", "value": "3120.45"},
            {
                "metric": "roas_all", "unit": "ratio", "value": "0.4210", "peer_percentile": "78.5",
                "cohort_age": "d7", "daily": ["0.30", "0.36", "0.40", "0.4210"]
            },
            {"metric": "cpi", "unit": "usd", "value": null}
        ],
        "insights": [
            insight(10, "1.5", "confirmed"),
            insight(11, "2.5", "confirmed"),
            insight(12, "9.9", "proposed"),
            insight(13, "3.5", "retired"),
            insight(14, "2.0", "confirmed")
        ]
    })
}

fn parse(value: Value) -> EvidenceRequest {
    serde_json::from_value(value).expect("request parses")
}

fn pack_of(value: Value) -> EvidencePack {
    build_pack(&parse(value)).expect("pack builds")
}

fn tokens_of(pack: &EvidencePack) -> usize {
    estimate_tokens(&serde_json::to_string(pack).unwrap())
}

fn keys(value: &Value, found: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (key, entry) in map {
                found.push(key.clone());
                keys(entry, found);
            }
        }
        Value::Array(items) => items.iter().for_each(|item| keys(item, found)),
        _ => {}
    }
}

fn ids(pack: &EvidencePack) -> Vec<String> {
    let facts = pack.facts.iter().map(|fact| fact.id.to_string());
    let gates = pack.gates.iter().map(|gate| gate.id.to_string());
    let insights = pack.insights.iter().map(|insight| insight.id.to_string());
    facts.chain(gates).chain(insights).collect()
}

fn contiguous(pack: &EvidencePack) -> bool {
    let numbered = ids(pack);
    numbered == (1..=numbered.len()).map(|n| format!("E{n}")).collect::<Vec<_>>()
}

#[test]
fn pack_has_no_label_field_anywhere() {
    let pack = pack_of(request_json());
    let value = serde_json::to_value(&pack).unwrap();
    let mut found = Vec::new();
    keys(&value, &mut found);

    assert!(
        found.iter().all(|key| !key.to_lowercase().contains("label")),
        "keys: {found:?}"
    );
    let mut top: Vec<&str> = value.as_object().unwrap().keys().map(String::as_str).collect();
    top.sort();
    assert_eq!(
        top,
        [
            "evaluation_id",
            "evidence_pack_hash",
            "facts",
            "formula_version_id",
            "gates",
            "generated_at",
            "insights",
            "schema_version",
            "subject"
        ]
    );
}

#[test]
fn pack_is_a_valid_contract_document_and_survives_a_round_trip() {
    let pack = pack_of(request_json());
    let text = serde_json::to_string(&pack).unwrap();
    let again: EvidencePack = serde_json::from_str(&text).expect("strict contract type accepts the pack");

    assert_eq!(again, pack);
    assert_eq!(pack.gates.len(), 5);
}

#[test]
fn a_label_in_the_request_is_rejected() {
    let mut top = request_json();
    top["label"] = json!("winner");
    assert!(serde_json::from_value::<EvidenceRequest>(top).is_err());

    let mut nested = request_json();
    nested["subject"]["label"] = json!("winner");
    assert!(serde_json::from_value::<EvidenceRequest>(nested).is_err());

    let mut metric = request_json();
    metric["metrics"][0]["label"] = json!("winner");
    assert!(serde_json::from_value::<EvidenceRequest>(metric).is_err());
}

#[test]
fn same_input_gives_the_same_hash() {
    let first = pack_of(request_json());
    let second = pack_of(request_json());

    assert_eq!(first.evidence_pack_hash, second.evidence_pack_hash);
    assert_eq!(
        serde_json::to_string(&first).unwrap(),
        serde_json::to_string(&second).unwrap()
    );
}

#[test]
fn the_hash_is_sha256_of_the_canonical_pack_without_the_hash_field() {
    let pack = pack_of(request_json());
    let mut value = serde_json::to_value(&pack).unwrap();
    value.as_object_mut().unwrap().remove("evidence_pack_hash");

    assert_eq!(pack.evidence_pack_hash.as_str(), sha256_hex(&canonical_json(&value)));
    assert_eq!(pack.evidence_pack_hash.as_str(), hash_of(&pack));
}

#[test]
fn the_hash_ignores_input_key_order_and_trailing_zeros() {
    let mut value = request_json();
    value["metrics"][0]["value"] = json!("3120.4500");
    let object = value.as_object().unwrap();
    let mut entries: Vec<String> = object
        .iter()
        .map(|(key, entry)| format!("{}:{}", Value::String(key.clone()), entry))
        .collect();
    entries.reverse();
    let reordered: Value = serde_json::from_str(&format!("{{{}}}", entries.join(","))).unwrap();

    assert_eq!(
        pack_of(reordered).evidence_pack_hash,
        pack_of(request_json()).evidence_pack_hash
    );
}

#[test]
fn a_different_input_gives_a_different_hash() {
    let mut other = request_json();
    other["metrics"][0]["value"] = json!("3120.46");

    assert_ne!(
        pack_of(other).evidence_pack_hash,
        pack_of(request_json()).evidence_pack_hash
    );
}

#[test]
fn facts_gates_and_insights_are_numbered_in_one_sequence() {
    let pack = pack_of(request_json());

    assert!(contiguous(&pack));
    assert_eq!(pack.facts.first().unwrap().id.as_str(), "E1");
    assert_eq!(
        pack.gates.first().unwrap().id.as_str(),
        format!("E{}", pack.facts.len() + 1)
    );
}

#[test]
fn trend_facts_carry_velocity_and_acceleration_of_the_latest_day() {
    let pack = pack_of(request_json());
    let trend: Vec<(FactStat, Option<String>)> = pack
        .facts
        .iter()
        .filter(|fact| fact.stat != FactStat::Value)
        .map(|fact| (fact.stat, fact.value.as_ref().map(ToString::to_string)))
        .collect();

    // daily 0.30, 0.36, 0.40, 0.4210: latest velocity 0.021, previous 0.04, so acceleration -0.019.
    assert_eq!(
        trend,
        [
            (FactStat::Velocity, Some("0.021".to_owned())),
            (FactStat::Acceleration, Some("-0.019".to_owned()))
        ]
    );
    let ranked = pack
        .facts
        .iter()
        .find(|fact| fact.stat == FactStat::Value && fact.peer_percentile.is_some());
    assert_eq!(ranked.unwrap().peer_percentile.as_ref().unwrap().as_str(), "78.5");
    assert!(
        pack.facts
            .iter()
            .filter(|fact| fact.stat != FactStat::Value)
            .all(|fact| fact.peer_percentile.is_none())
    );
}

#[test]
fn a_pending_metric_stays_null_and_makes_no_trend() {
    let pack = pack_of(request_json());
    let cpi: Vec<_> = pack.facts.iter().filter(|fact| fact.metric.as_str() == "cpi").collect();

    assert_eq!(cpi.len(), 1);
    assert!(cpi.first().unwrap().value.is_none());
}

#[test]
fn only_confirmed_insights_enter_the_pack_strongest_lift_first() {
    let pack = pack_of(request_json());
    let lifts: Vec<&str> = pack.insights.iter().map(|insight| insight.lift.as_str()).collect();

    assert_eq!(lifts, ["2.5", "2", "1.5"]);
    let proposed_or_retired = [uuid(12), uuid(13)];
    assert!(
        pack.insights
            .iter()
            .all(|insight| !proposed_or_retired.iter().any(|id| id == insight.insight_id.as_str()))
    );
}

#[test]
fn at_most_five_insights_and_duplicates_are_dropped() {
    let mut request = request_json();
    let mut many: Vec<Value> = (20..30)
        .map(|n| insight(n, &format!("{}.5", n - 18), "confirmed"))
        .collect();
    many.push(insight(29, "99", "confirmed"));
    request["insights"] = Value::Array(many);
    let pack = pack_of(request);

    assert_eq!(pack.insights.len(), 5);
    let unique: std::collections::HashSet<&str> = pack.insights.iter().map(|i| i.insight_id.as_str()).collect();
    assert_eq!(unique.len(), 5);
}

#[test]
fn gate_results_follow_the_five_gates() {
    let mut request = request_json();
    request["gate_inputs"]["active_days"] = json!(3);
    request["gate_inputs"]["installs"] = Value::Null;
    request["gate_inputs"]["coverage"] = json!("80");
    let pack = pack_of(request);
    let rows: Vec<(String, bool, Option<String>, String)> = pack
        .gates
        .iter()
        .map(|gate| {
            (
                gate.gate.to_string(),
                gate.passed,
                gate.observed.as_ref().map(ToString::to_string),
                gate.threshold.to_string(),
            )
        })
        .collect();

    let row = |gate: &str, passed: bool, observed: Option<&str>, threshold: &str| {
        (
            gate.to_owned(),
            passed,
            observed.map(str::to_owned),
            threshold.to_owned(),
        )
    };
    assert_eq!(
        rows,
        [
            row("G1", false, Some("3"), "7"),
            row("G2", true, Some("3120.45"), "2500"),
            row("G3", false, None, "400"),
            row("G4", false, Some("80"), "90"),
            row("G5", true, Some("71"), "68"),
        ]
    );
}

#[test]
fn a_pending_input_fails_g4_and_shows_data_trust() {
    let mut request = request_json();
    request["gate_inputs"]["has_pending"] = json!(true);
    let pack = pack_of(request);
    let g4 = pack.gates.iter().find(|gate| gate.gate.as_str() == "G4").unwrap();

    assert!(!g4.passed);
    assert_eq!(g4.observed.as_ref().unwrap().as_str(), "88");
    assert_eq!(g4.threshold.as_str(), "82");
}

#[test]
fn thresholds_come_from_the_formula_version() {
    let mut request = request_json();
    request["thresholds"] = json!({"winner_min_days_android": 14, "winner_min_spend_usd": 5000});
    let pack = pack_of(request);
    let gates: Vec<(bool, String)> = pack
        .gates
        .iter()
        .take(2)
        .map(|g| (g.passed, g.threshold.to_string()))
        .collect();

    assert_eq!(gates, [(false, "14".to_owned()), (false, "5000".to_owned())]);
}

fn g1_of(pack: &EvidencePack) -> (bool, String, String) {
    let g1 = pack.gates.iter().find(|gate| gate.gate.as_str() == "G1").unwrap();
    (
        g1.passed,
        g1.observed.as_ref().unwrap().to_string(),
        g1.threshold.to_string(),
    )
}

#[test]
fn a_subscription_app_on_android_needs_ten_days_by_default() {
    let mut request = request_json();
    request["monetization"] = json!("sub");
    request["gate_inputs"]["active_days"] = json!(8);

    assert_eq!(g1_of(&pack_of(request)), (false, "8".to_owned(), "10".to_owned()));
}

#[test]
fn a_non_subscription_app_on_android_needs_seven_days_by_default() {
    for monetization in ["iaa", "iap", "hybrid"] {
        let mut request = request_json();
        request["monetization"] = json!(monetization);
        request["gate_inputs"]["active_days"] = json!(8);

        assert_eq!(
            g1_of(&pack_of(request)),
            (true, "8".to_owned(), "7".to_owned()),
            "{monetization}"
        );
    }
}

#[test]
fn monetization_is_required_and_checked() {
    let mut missing = request_json();
    missing.as_object_mut().unwrap().remove("monetization");
    assert!(serde_json::from_value::<EvidenceRequest>(missing).is_err());

    let mut unknown = request_json();
    unknown["monetization"] = json!("subscription");
    assert!(serde_json::from_value::<EvidenceRequest>(unknown).is_err());
}

#[test]
fn the_hash_ignores_trailing_zeros_in_the_peer_percentile() {
    let mut padded = request_json();
    padded["metrics"][1]["peer_percentile"] = json!("78.50");
    let pack = pack_of(padded);

    assert_eq!(pack.facts[1].peer_percentile.as_ref().unwrap().as_str(), "78.5");
    assert_eq!(pack.evidence_pack_hash, pack_of(request_json()).evidence_pack_hash);
}

#[test]
fn too_many_trend_facts_are_dropped_instead_of_failing() {
    let names = [
        "spend_usd",
        "impressions",
        "link_clicks",
        "attributed_installs",
        "click_through_installs",
        "view_through_installs",
        "cpm",
        "link_ctr",
        "cpc",
        "ct_cvr",
        "mmp_cvr",
        "ipm",
        "cpi",
        "platform_cpi",
        "roas_all",
        "roas_ad",
        "roas_iap",
        "roas_sub",
        "ltv",
        "hook_rate",
        "retention",
        "score",
        "s_rev",
        "s_acq",
    ];
    let mut request = request_json();
    request["metrics"] = Value::Array(
        names
            .iter()
            .map(|name| json!({"metric": name, "unit": "ratio", "value": "1", "daily": ["1", "2", "4", "7"]}))
            .collect(),
    );
    let pack = build_pack_within(&parse(request), usize::MAX).expect("pack builds");
    let values = pack.facts.iter().filter(|fact| fact.stat == FactStat::Value).count();

    assert_eq!(pack.facts.len(), 60);
    assert_eq!(values, names.len());
    assert!(contiguous(&pack));
}

#[test]
fn an_oversized_pack_loses_insights_first_and_never_a_gate() {
    let full = pack_of(request_json());
    let limit = tokens_of(&full) - 1;
    let cut = build_pack_within(&parse(request_json()), limit).unwrap();

    assert_eq!(cut.insights.len(), full.insights.len() - 1);
    assert_eq!(
        cut.insights.first().unwrap().insight_id,
        full.insights.first().unwrap().insight_id
    );
    assert_eq!(cut.gates.len(), 5);
    assert_eq!(cut.facts.len(), full.facts.len());
    assert!(tokens_of(&cut) <= limit);
    assert!(contiguous(&cut));
}

#[test]
fn the_weakest_insight_is_the_first_to_go() {
    let full = pack_of(request_json());
    let weakest = full.insights.last().unwrap().insight_id.clone();
    let cut = build_pack_within(&parse(request_json()), tokens_of(&full) - 1).unwrap();

    assert!(cut.insights.iter().all(|insight| insight.insight_id != weakest));
}

#[test]
fn when_insights_are_gone_trend_facts_go_before_gates_and_ids_stay_contiguous() {
    let full = pack_of(request_json());
    let no_insights = {
        let mut request = request_json();
        request["insights"] = json!([]);
        pack_of(request)
    };
    let cut = build_pack_within(&parse(request_json()), tokens_of(&no_insights) - 1).unwrap();

    assert!(cut.insights.is_empty());
    assert_eq!(cut.gates.len(), 5);
    assert!(cut.facts.len() < full.facts.len());
    assert!(cut.facts.iter().any(|fact| fact.stat == FactStat::Value));
    assert!(contiguous(&cut));
}

#[test]
fn gates_survive_even_a_limit_nothing_can_meet() {
    let cut = build_pack_within(&parse(request_json()), 1).unwrap();

    assert!(cut.insights.is_empty());
    assert_eq!(cut.gates.len(), 5);
    assert!(cut.facts.iter().all(|fact| fact.stat == FactStat::Value));
}

#[test]
fn a_typical_full_pack_stays_inside_the_token_limit() {
    let mut request = request_json();
    request["metrics"] = Value::Array(
        [
            "spend_usd",
            "impressions",
            "link_clicks",
            "cpm",
            "link_ctr",
            "cpc",
            "cpi",
            "ipm",
            "roas_all",
            "ltv",
            "score",
        ]
        .iter()
        .map(|name| {
            json!({"metric": name, "unit": "ratio", "value": "1.2345", "peer_percentile": "50.5",
                   "cohort_age": "d7", "daily": ["1", "2", "4", "7"]})
        })
        .collect(),
    );
    let pack = pack_of(request);

    assert!(tokens_of(&pack) <= 3_000, "{} tokens", tokens_of(&pack));
}

async fn post(body: &str) -> (StatusCode, Value) {
    let response = http::router()
        .oneshot(
            Request::post("/internal/evidence-pack")
                .header("content-type", "application/json")
                .body(Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn endpoint_returns_the_pack() {
    let (status, body) = post(&request_json().to_string()).await;

    assert_eq!(status, StatusCode::OK);
    let pack: EvidencePack = serde_json::from_value(body).expect("response is an evidence pack");
    assert_eq!(pack, pack_of(request_json()));
}

#[tokio::test]
async fn endpoint_rejects_a_label_with_422() {
    let mut request = request_json();
    request["label"] = json!("winner");
    let (status, body) = post(&request.to_string()).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"], "invalid_request");
}

#[tokio::test]
async fn endpoint_rejects_a_pack_that_cannot_be_built_with_422() {
    let mut request = request_json();
    request["metrics"] = json!([]);
    let (status, body) = post(&request.to_string()).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["error"], "invalid_request");
}

#[tokio::test]
async fn endpoint_rejects_broken_json_with_400() {
    let (status, body) = post("{").await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "invalid_request");
}

#[tokio::test]
async fn evidence_pack_is_post_only() {
    let response = http::router()
        .oneshot(Request::get("/internal/evidence-pack").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
}
