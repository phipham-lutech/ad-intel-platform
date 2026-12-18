import { loadEnv } from "@adintel/shared";
import { z } from "zod";

// The same threshold as ai-attributes: a video is worth an analysis once its Creative spends what makes it worth
// labelling.
export const DEFAULT_MIN_SPEND_USD = "200";

const videoAnalysisEnvSchema = z.object({
  AI_ATTRIBUTES_MIN_SPEND_USD: z
    .string()
    .regex(/^\d+(\.\d{1,6})?$/u, "must be a non-negative decimal")
    .default(DEFAULT_MIN_SPEND_USD),
});

export function loadVideoAnalysisMinSpend(source?: Record<string, string | undefined>): string {
  const env = source ? loadEnv(videoAnalysisEnvSchema, source) : loadEnv(videoAnalysisEnvSchema);
  return env.AI_ATTRIBUTES_MIN_SPEND_USD;
}
