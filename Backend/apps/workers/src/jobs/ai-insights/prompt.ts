import { llmInsightOutputV1 } from "@adintel/contracts";
import { z } from "zod";

import type { CandidateGroup } from "./candidates";
import type { LlmInput, LlmOutputSchema } from "@adintel/llm-gateway";

// Changes with the wording of the prompt. Must equal the promptVersion of the INSIGHT_DRAFT purpose in the gateway
// config, so ai_runs and eval scores group by the prompt that was actually sent.
export const INSIGHT_DRAFT_PROMPT_VERSION = "insight-v1";

// The provider is told the shape through JSON mode; checking it is the verifier's job, so a wrong shape is retried with
// the error instead of being treated as a provider failure.
export const INSIGHT_OUTPUT_SCHEMA: LlmOutputSchema<unknown> = {
  name: "llm_insight_output",
  jsonSchema: z.toJSONSchema(llmInsightOutputV1.LlmInsightOutput, { target: "draft-2020-12" }),
  parse: (value) => value,
};

const SYSTEM_PROMPT = [
  "You turn statistical Lift results about advertising Creative Attributes into short findings (Insights) for a",
  "performance marketing operator. You are advisory only.",
  "",
  "Rules:",
  [
    "1. Use only the JSON evidence in the user message. Each item E1..En is one Lift result: the win rate of",
    "Creatives that have an attribute value (with) against Creatives that do not (without). lift is win_rate_with",
    "divided by win_rate_without; ci_low and ci_high are the bounds of its confidence interval. Every item listed",
    "already has an interval that excludes 1, and direction says on which side. Do not use outside knowledge.",
  ].join(" "),
  [
    "2. Write at most one Insight per attribute value. Use statement_code attribute_value_outperforms for items whose",
    "direction is outperforms and attribute_value_underperforms for items whose direction is underperforms.",
    "attribute and value must repeat the attribute and value of the items you cite.",
  ].join(" "),
  [
    "3. evidence_ids lists the ids of the items the Insight rests on, at least one. All cited items must have the",
    "same attribute and value and the same direction as the Insight. Never invent an id.",
  ].join(" "),
  [
    "4. Every number you write in text_vi must come from the items you cite. You may round it to fewer digits.",
    "Do not compute new numbers: no sums, differences, ratios or percentage changes.",
  ].join(" "),
  [
    "5. Describe an association, never a cause: say the Creatives with the value win more or less often, not that the",
    "value makes them win. Do not give advice and do not name a Campaign.",
  ].join(" "),
  [
    "6. Write every text_vi in Vietnamese, one or two short sentences. Keep technical terms such as Lift, Win Rate,",
    "Creative, Hook and CTA in English.",
  ].join(" "),
  '7. If nothing deserves an Insight, answer {"insights": []}. Reply with one JSON object that matches the schema and',
  "   nothing else.",
].join("\n");

function evidenceView(group: CandidateGroup): string {
  return JSON.stringify({
    subject: { os: group.os, platform_code: group.platformCode, basis: group.basis, computed_on: group.computedOn },
    evidence: group.candidates.map(({ evidenceId, row, direction }) => ({
      id: evidenceId,
      attribute: row.attribute,
      value: row.value,
      cohort_age: row.cohortAge,
      direction,
      with_n: row.withN,
      without_n: row.withoutN,
      win_rate_with: row.winRateWith,
      win_rate_without: row.winRateWithout,
      lift: row.lift,
      ci_low: row.ciLow,
      ci_high: row.ciHigh,
    })),
  });
}

// The only parameter is the group of Lift rows; the App id and the row ids stay out of the prompt.
export function buildInsightDraftPrompt(group: CandidateGroup): LlmInput {
  return { system: SYSTEM_PROMPT, user: `Lift evidence:\n${evidenceView(group)}` };
}
