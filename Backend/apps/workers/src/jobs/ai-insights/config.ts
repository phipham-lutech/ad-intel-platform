import { loadEnv, optionalEnv } from "@adintel/shared";
import { z } from "zod";

import { DEFAULT_MAX_CALLS_PER_RUN, DEFAULT_MAX_CANDIDATES_PER_CALL } from "./ai-insights-job";

// The model is asked about at most 10 Lift rows at a time: llm-insight-output.v1 allows 10 drafts per answer.
const MAX_CANDIDATES_LIMIT = 10;

export const aiInsightsEnvSchema = z.object({
  GEMINI_API_KEY: optionalEnv(z.string().min(1)),
  OPENAI_API_KEY: optionalEnv(z.string().min(1)),
  // Full LlmGatewayConfig as JSON (purposes and pricing); the built-in defaults apply when it is absent.
  LLM_GATEWAY_CONFIG_JSON: optionalEnv(z.string().min(1)),
  AI_INSIGHTS_MAX_CANDIDATES_PER_CALL: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_CANDIDATES_LIMIT)
    .default(DEFAULT_MAX_CANDIDATES_PER_CALL),
  AI_INSIGHTS_MAX_CALLS_PER_RUN: z.coerce.number().int().min(1).max(500).default(DEFAULT_MAX_CALLS_PER_RUN),
});

export type AiInsightsEnv = z.output<typeof aiInsightsEnvSchema>;

export function loadAiInsightsEnv(source?: Record<string, string | undefined>): AiInsightsEnv {
  return source ? loadEnv(aiInsightsEnvSchema, source) : loadEnv(aiInsightsEnvSchema);
}
