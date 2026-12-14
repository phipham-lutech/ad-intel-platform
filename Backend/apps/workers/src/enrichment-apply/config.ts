import { loadEnv } from "@adintel/shared";
import { z } from "zod";

export const enrichmentApplyEnvSchema = z.object({
  ENRICHMENT_APPLY_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(100),
  ENRICHMENT_APPLY_MAX_PER_RUN: z.coerce.number().int().min(1).max(100_000).default(2000),
  ENRICHMENT_APPLY_GIVE_UP_DAYS: z.coerce.number().min(0).max(365).default(7),
  ENRICHMENT_APPLY_RETRY_MINUTES: z.coerce.number().min(1).max(1440).default(30),
  ENRICHMENT_APPLY_STALE_RETRY_HOURS: z.coerce.number().min(1).max(720).default(24),
});

export type EnrichmentApplyEnv = z.output<typeof enrichmentApplyEnvSchema>;

export function loadEnrichmentApplyEnv(source?: Record<string, string | undefined>): EnrichmentApplyEnv {
  return source ? loadEnv(enrichmentApplyEnvSchema, source) : loadEnv(enrichmentApplyEnvSchema);
}
