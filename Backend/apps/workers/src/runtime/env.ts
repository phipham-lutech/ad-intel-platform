import { loadEnv } from "@adintel/shared";
import { z } from "zod";

import { DEFAULT_BACKLOG_LIMITS } from "./backlog-gate";
import { dailyOperationsSchema } from "./daily-operations";
import { DEFAULT_BACKFILL_BUCKET_SHARE, DEFAULT_DELIVERY_TODAY_EVERY_MS } from "./queue-registry";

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

const backlogLimit = (fallback: number) =>
  z.preprocess((value) => (value === "" ? undefined : value), z.coerce.number().int().min(1).default(fallback));

export const runtimeEnvSchema = z.object({
  REDIS_URL: z.url(),
  R2_ENDPOINT: z.url(),
  R2_ACCESS_KEY_ID: requiredText,
  R2_SECRET_ACCESS_KEY: requiredText,
  R2_BUCKET_RAW: requiredText,
  R2_REGION: requiredText.default("us-east-1"),
  BACKFILL_BUCKET_SHARE: backfillShare,
  WORKER_CONCURRENCY: workerConcurrency,
  DELIVERY_TODAY_EVERY_MS: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.coerce.number().int().min(60_000).default(DEFAULT_DELIVERY_TODAY_EVERY_MS),
  ),
  GOOGLE_ADS_DAILY_OPERATIONS: dailyOperationsSchema,
  INGEST_GROUP: z.string().min(1).default("data-core"),
  INGEST_BACKLOG_FRESH: backlogLimit(DEFAULT_BACKLOG_LIMITS.fresh),
  INGEST_BACKLOG_YESTERDAY: backlogLimit(DEFAULT_BACKLOG_LIMITS.yesterday),
  INGEST_BACKLOG_RECENT: backlogLimit(DEFAULT_BACKLOG_LIMITS.recent),
  INGEST_BACKLOG_BULK: backlogLimit(DEFAULT_BACKLOG_LIMITS.bulk),
});

export type RuntimeEnv = z.output<typeof runtimeEnvSchema>;

export function loadRuntimeEnv(source?: Record<string, string | undefined>): RuntimeEnv {
  return source ? loadEnv(runtimeEnvSchema, source) : loadEnv(runtimeEnvSchema);
}
