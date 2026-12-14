import type { LlmInput } from "../types";
import type { VerifierIssue } from "./recommendation-verifier";
import type { evidencePackV1 } from "@adintel/contracts";

// Đổi khi sửa chữ của prompt. Giá trị này phải khớp promptVersion của purpose EVALUATION_EXPLAIN trong cấu hình
// gateway để điểm eval và ai_runs gom đúng theo phiên bản.
export const EVALUATION_EXPLAIN_PROMPT_VERSION = "eval-explain-v1";

const SYSTEM_PROMPT = [
  "You explain one advertising Evaluation to a performance marketing operator. You are advisory only.",
  "",
  "Rules:",
  [
    "1. Use only the JSON evidence pack in the user message. It holds numbered facts, the result of five gates",
    "and confirmed insights. The gates are G1 active days, G2 cumulative spend, G3 attributed installs,",
    "G4 data trust and coverage, G5 stability over time. Do not use outside knowledge and do not assume",
    "anything the pack does not state.",
  ].join(" "),
  [
    "2. Every claim, counter evidence item and action cites at least one evidence id from the pack in",
    "evidence_ids. Never invent an id.",
  ].join(" "),
  [
    "3. Every number you write in text_vi must come from the evidence you cite. You may round it to fewer",
    "digits. Do not compute new numbers: no sums, differences, ratios or growth rates. A null value means",
    "unknown: do not guess it.",
  ].join(" "),
  [
    "4. Always give at least one counter evidence item: a fact or a failed gate that argues against your verdict.",
    "If the pack is too thin to judge, answer verdict insufficient_evidence with empty claims, counter_evidence",
    "and actions.",
  ].join(" "),
  "5. Do not recommend scaling (verdict scale or action increase_budget) while any of gates G1 to G4 has not passed.",
  [
    "6. Write every text_vi in Vietnamese, short and specific. Keep technical terms such as ROAS, CPI, IPM,",
    "Gate, Score, Spend and Peer Group in English.",
  ].join(" "),
  "7. Reply with one JSON object that matches the schema and nothing else.",
  "   verdict is one of: scale, hold, cut, refresh_creative, insufficient_evidence.",
  "   action is one of: increase_budget, keep_budget, decrease_budget, pause, refresh_creative, wait_for_data.",
].join("\n");

// What the model sees of the pack: the evidence itself, without ids and hashes that only cost tokens.
function evidenceView(pack: evidencePackV1.EvidencePack): string {
  const { level, os, platform_code, cohort_age, eval_date, platform_only } = pack.subject;
  return JSON.stringify({
    subject: { level, os, platform_code, cohort_age, eval_date, platform_only },
    facts: pack.facts,
    gates: pack.gates,
    insights: pack.insights.map(({ id, attribute, value, basis, lift, ci_low, ci_high, with_n, without_n }) => ({
      id,
      attribute,
      value,
      basis,
      lift,
      ci_low,
      ci_high,
      with_n,
      without_n,
    })),
  });
}

// The only parameter is the pack. The Label of the Evaluation has no way into the prompt (ADR 0005).
export function buildEvaluationExplainPrompt(pack: evidencePackV1.EvidencePack): LlmInput {
  return {
    system: SYSTEM_PROMPT,
    user: `Evidence pack:\n${evidenceView(pack)}`,
  };
}

const MAX_ISSUES_IN_NOTICE = 12;

// Appended to the user message for the one retry. It lists what the verifier found, and nothing about the Label.
export function buildRetryNotice(issues: readonly VerifierIssue[]): string {
  const lines = issues.slice(0, MAX_ISSUES_IN_NOTICE).map((issue) => `- ${issue.path}: ${issue.message}`);
  return [
    "Your previous answer was rejected by the verifier:",
    ...lines,
    "Fix every problem and answer again with the full JSON object. Use only evidence ids and numbers from the pack.",
  ].join("\n");
}
