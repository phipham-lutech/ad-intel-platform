import { loadEnv } from "@adintel/shared";
import { z } from "zod";

import { PHASH_BITS } from "./phash";

export const creativeIdentityEnvSchema = z.object({
  CREATIVE_PHASH_MAX_HAMMING: z.coerce.number().int().min(0).max(PHASH_BITS).default(6),
  CREATIVE_IDENTITY_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
  CREATIVE_IDENTITY_MAX_PER_RUN: z.coerce.number().int().min(1).max(100_000).default(2000),
});

export type CreativeIdentityEnv = z.output<typeof creativeIdentityEnvSchema>;

export function loadCreativeIdentityEnv(source?: Record<string, string | undefined>): CreativeIdentityEnv {
  return source ? loadEnv(creativeIdentityEnvSchema, source) : loadEnv(creativeIdentityEnvSchema);
}
