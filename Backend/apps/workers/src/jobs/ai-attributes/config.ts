import { loadEnv } from "@adintel/shared";
import { z } from "zod";

import { DEFAULT_AI_ATTRIBUTES_CONFIG } from "./ai-attributes";

import type { AiAttributesConfig } from "./types";

const aiAttributesEnvSchema = z.object({
  AI_ATTRIBUTES_MIN_SPEND_USD: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/, "must be a non-negative decimal")
    .default(DEFAULT_AI_ATTRIBUTES_CONFIG.minSpendUsd),
  AI_ATTRIBUTES_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(DEFAULT_AI_ATTRIBUTES_CONFIG.batchSize),
});

export function loadAiAttributesConfig(source?: Record<string, string | undefined>): AiAttributesConfig {
  const env = source ? loadEnv(aiAttributesEnvSchema, source) : loadEnv(aiAttributesEnvSchema);
  return {
    ...DEFAULT_AI_ATTRIBUTES_CONFIG,
    minSpendUsd: env.AI_ATTRIBUTES_MIN_SPEND_USD,
    batchSize: env.AI_ATTRIBUTES_BATCH_SIZE,
  };
}
