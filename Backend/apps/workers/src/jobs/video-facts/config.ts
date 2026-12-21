import { loadEnv } from "@adintel/shared";
import { z } from "zod";

// The same threshold as ai-attributes: a video is worth its facts once its Creative spends what makes it worth
// labelling.
export const DEFAULT_MIN_SPEND_USD = "200";
export const DEFAULT_MAX_PER_TICK = 3;

const videoFactsEnvSchema = z.object({
  AI_ATTRIBUTES_MIN_SPEND_USD: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/u, "must be a non-negative decimal")
    .default(DEFAULT_MIN_SPEND_USD),
  VIDEO_FACTS_MAX_PER_TICK: z.coerce.number().int().min(1).max(20).default(DEFAULT_MAX_PER_TICK),
});

export interface VideoFactsConfig {
  readonly minSpendUsd: string;
  readonly maxPerTick: number;
}

export function loadVideoFactsConfig(source?: Record<string, string | undefined>): VideoFactsConfig {
  const env = source ? loadEnv(videoFactsEnvSchema, source) : loadEnv(videoFactsEnvSchema);
  return { minSpendUsd: env.AI_ATTRIBUTES_MIN_SPEND_USD, maxPerTick: env.VIDEO_FACTS_MAX_PER_TICK };
}
