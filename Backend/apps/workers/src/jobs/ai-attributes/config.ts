import { loadEnv, optionalEnv } from "@adintel/shared";
import { z } from "zod";

import { DEFAULT_AI_ATTRIBUTES_CONFIG } from "./ai-attributes";

import type { AiAttributesConfig } from "./types";

const aiAttributesEnvSchema = z.object({
  GEMINI_API_KEY: optionalEnv(z.string().min(1)),
  OPENAI_API_KEY: optionalEnv(z.string().min(1)),
  // Full LlmGatewayConfig as JSON (purposes and pricing); the built-in defaults apply when it is absent.
  LLM_GATEWAY_CONFIG_JSON: optionalEnv(z.string().min(1)),
  AI_ATTRIBUTES_MIN_SPEND_USD: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/, "must be a non-negative decimal")
    .default(DEFAULT_AI_ATTRIBUTES_CONFIG.minSpendUsd),
  AI_ATTRIBUTES_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(DEFAULT_AI_ATTRIBUTES_CONFIG.batchSize),
});

export type AiAttributesEnv = z.output<typeof aiAttributesEnvSchema>;

export function loadAiAttributesEnv(source?: Record<string, string | undefined>): AiAttributesEnv {
  return source ? loadEnv(aiAttributesEnvSchema, source) : loadEnv(aiAttributesEnvSchema);
}

export function loadAiAttributesConfig(source?: Record<string, string | undefined>): AiAttributesConfig {
  const env = loadAiAttributesEnv(source);
  return {
    ...DEFAULT_AI_ATTRIBUTES_CONFIG,
    minSpendUsd: env.AI_ATTRIBUTES_MIN_SPEND_USD,
    batchSize: env.AI_ATTRIBUTES_BATCH_SIZE,
  };
}
