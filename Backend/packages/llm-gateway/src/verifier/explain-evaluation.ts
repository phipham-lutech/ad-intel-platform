import { llmRecommendationOutputV1 } from "@adintel/contracts";
import { z } from "zod";

import { buildEvaluationExplainPrompt, buildRetryNotice } from "./recommendation-prompt";
import { verifyRecommendation } from "./recommendation-verifier";
import { generateVerified } from "./verified-generate";

import type { LlmRecommendationOutput } from "./recommendation-verifier";
import type { VerifiedGenerateResult, VerifierRunLog } from "./verified-generate";
import type { LlmGateway, LlmOutputSchema } from "../types";
import type { commonV1, evidencePackV1 } from "@adintel/contracts";

// The provider is told the shape through JSON mode; checking it is the verifier's job (rule 1), so a wrong shape is
// retried with the error instead of being treated as a provider failure.
export const RECOMMENDATION_OUTPUT_SCHEMA: LlmOutputSchema<unknown> = {
  name: "llm_recommendation_output",
  jsonSchema: z.toJSONSchema(llmRecommendationOutputV1.LlmRecommendationOutput, { target: "draft-2020-12" }),
  parse: (value) => value,
};

export interface ExplainEvaluationOptions {
  readonly gateway: LlmGateway;
  readonly runLog: VerifierRunLog;
  readonly pack: evidencePackV1.EvidencePack;
  // Used to verify the answer. It is not an input of the prompt.
  readonly label: commonV1.Label;
}

export type ExplainEvaluationResult = VerifiedGenerateResult<LlmRecommendationOutput>;

// Purpose EVALUATION_EXPLAIN end to end: prompt from the pack, generate, verify, one retry with the errors.
export function explainEvaluation(options: ExplainEvaluationOptions): Promise<ExplainEvaluationResult> {
  const { pack, label } = options;
  return generateVerified<LlmRecommendationOutput>({
    gateway: options.gateway,
    runLog: options.runLog,
    request: {
      purpose: "EVALUATION_EXPLAIN",
      input: buildEvaluationExplainPrompt(pack),
      schema: RECOMMENDATION_OUTPUT_SCHEMA,
      evidencePackHash: pack.evidence_pack_hash,
    },
    verify: (raw) => verifyRecommendation({ raw, pack, label }),
    retryNotice: buildRetryNotice,
  });
}
