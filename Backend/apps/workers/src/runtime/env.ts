import { loadEnv } from "@adintel/shared";
import { z } from "zod";

const requiredText = z.string().min(1);

export const runtimeEnvSchema = z.object({
  REDIS_URL: z.url(),
  R2_ENDPOINT: z.url(),
  R2_ACCESS_KEY_ID: requiredText,
  R2_SECRET_ACCESS_KEY: requiredText,
  R2_BUCKET_RAW: requiredText,
  R2_REGION: requiredText.default("us-east-1"),
});

export type RuntimeEnv = z.output<typeof runtimeEnvSchema>;

export function loadRuntimeEnv(source?: Record<string, string | undefined>): RuntimeEnv {
  return source ? loadEnv(runtimeEnvSchema, source) : loadEnv(runtimeEnvSchema);
}
