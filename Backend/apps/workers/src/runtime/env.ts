import { loadEnv } from "@adintel/shared";
import { z } from "zod";

import { DEFAULT_BACKFILL_BUCKET_SHARE } from "./queue-registry";

const requiredText = z.string().min(1);

const backfillShare = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.coerce.number().gt(0).lt(1).default(DEFAULT_BACKFILL_BUCKET_SHARE),
);

export const DEFAULT_WORKER_CONCURRENCY = 16;

const workerConcurrency = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.coerce.number().int().min(1).max(256).default(DEFAULT_WORKER_CONCURRENCY),
);

export const runtimeEnvSchema = z.object({
  REDIS_URL: z.url(),
  R2_ENDPOINT: z.url(),
  R2_ACCESS_KEY_ID: requiredText,
  R2_SECRET_ACCESS_KEY: requiredText,
  R2_BUCKET_RAW: requiredText,
  R2_REGION: requiredText.default("us-east-1"),
  BACKFILL_BUCKET_SHARE: backfillShare,
  WORKER_CONCURRENCY: workerConcurrency,
});

export type RuntimeEnv = z.output<typeof runtimeEnvSchema>;

export function loadRuntimeEnv(source?: Record<string, string | undefined>): RuntimeEnv {
  return source ? loadEnv(runtimeEnvSchema, source) : loadEnv(runtimeEnvSchema);
}
