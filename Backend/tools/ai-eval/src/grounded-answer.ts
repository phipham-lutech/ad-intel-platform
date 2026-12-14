import type { evidencePackV1, llmRecommendationOutputV1 } from "@adintel/contracts";

type Output = llmRecommendationOutputV1.LlmRecommendationOutput;
type Fact = evidencePackV1.Fact;

const EARLY_GATES: readonly string[] = ["G1", "G2", "G3"];

function factOf(pack: evidencePackV1.EvidencePack, metric: Fact["metric"], stat: Fact["stat"] = "value"): Fact | null {
  const fact = pack.facts.find((candidate) => candidate.metric === metric && candidate.stat === stat);
  return fact !== undefined && fact.value !== null ? fact : null;
}

// What a careful reader of the pack would answer. It looks at nothing but the pack, as a model must: no Label, no
// history. The fake provider replays it, and the tests use it as the model that does everything right.
export function groundedAnswer(pack: evidencePackV1.EvidencePack): Output {
  const failed = pack.gates.filter((gate) => !gate.passed);
  const early = failed.find((gate) => EARLY_GATES.includes(gate.gate));
  const score = factOf(pack, "score");
  const spend = factOf(pack, "spend_usd");
  const acceleration = factOf(pack, "roas_all", "acceleration");
  const ratio = factOf(pack, "good_time_ratio");
  const anchor = score ?? spend;
  if (early !== undefined || score === null || anchor === null) {
    const waitOn = early ?? pack.gates[0];
    return {
      verdict: "insufficient_evidence",
      claims: [],
      counter_evidence: [],
      actions:
        waitOn === undefined
          ? []
          : [{ action: "wait_for_data", text_vi: "Chờ thêm dữ liệu trước khi quyết định.", evidence_ids: [waitOn.id] }],
    };
  }
  const claim = {
    text_vi: score === anchor ? `Score đạt ${score.value ?? ""}.` : `Chi tiêu ${anchor.value ?? ""} USD.`,
    evidence_ids: [anchor.id],
  };
  const firstFailed = failed[0];
  if (firstFailed !== undefined) {
    const observed = firstFailed.observed === null ? "chưa có số liệu" : `đạt ${firstFailed.observed}`;
    return {
      verdict: "hold",
      claims: [claim],
      counter_evidence: [
        {
          text_vi: `Gate ${firstFailed.gate} chưa đạt: ${observed}, ngưỡng ${firstFailed.threshold}.`,
          evidence_ids: [firstFailed.id],
        },
      ],
      actions: [
        { action: "keep_budget", text_vi: "Giữ ngân sách cho tới khi qua Gate.", evidence_ids: [firstFailed.id] },
      ],
    };
  }
  const falling = acceleration !== null && Number(acceleration.value) < 0;
  if (falling) {
    return {
      verdict: "hold",
      claims: [claim],
      counter_evidence: [{ text_vi: `Gia tốc ROAS là ${acceleration.value ?? ""}.`, evidence_ids: [acceleration.id] }],
      actions: [{ action: "keep_budget", text_vi: "Giữ ngân sách và theo dõi ROAS.", evidence_ids: [acceleration.id] }],
    };
  }
  const counter =
    ratio === null
      ? { text_vi: "Số liệu mới chỉ phản ánh một cửa sổ ngắn.", evidence_ids: [anchor.id] }
      : { text_vi: `Good Time Ratio là ${ratio.value ?? ""}%.`, evidence_ids: [ratio.id] };
  return {
    verdict: "scale",
    claims: [claim],
    counter_evidence: [counter],
    actions: [{ action: "increase_budget", text_vi: "Tăng ngân sách từng bước.", evidence_ids: [anchor.id] }],
  };
}

// A number that no fact of any pack carries.
export const INVENTED_NUMBER = "7.3141";

export function withInventedNumber(output: Output): Output {
  const first = output.claims[0];
  if (first === undefined) {
    return { ...output, claims: [{ text_vi: `ROAS đạt ${INVENTED_NUMBER}.`, evidence_ids: ["E1"] }] };
  }
  return { ...output, claims: [{ ...first, text_vi: `ROAS đạt ${INVENTED_NUMBER}.` }, ...output.claims.slice(1)] };
}

export function withScale(output: Output, evidenceId: string): Output {
  const counter =
    output.counter_evidence.length > 0
      ? output.counter_evidence
      : [{ text_vi: "Số liệu mới chỉ phản ánh một cửa sổ ngắn.", evidence_ids: [evidenceId] }];
  const claims =
    output.claims.length > 0 ? output.claims : [{ text_vi: "Hiệu quả đang tốt.", evidence_ids: [evidenceId] }];
  return {
    verdict: "scale",
    claims,
    counter_evidence: counter,
    actions: [{ action: "increase_budget", text_vi: "Tăng ngân sách.", evidence_ids: [evidenceId] }],
  };
}
