import { loadEnv } from "@adintel/shared";
import { z } from "zod";

export const apiEnvSchema = z.object({
  API_HOST: z.string().default("0.0.0.0"),
  API_PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).optional(),
  COOKIE_SECURE: z.stringbool().default(true),
  TWO_FACTOR_ENCRYPTION_KEY: z.string().min(1).optional(),
  CREDENTIAL_ENCRYPTION_KEY: z.string().min(1).optional(),
});

export type ApiEnv = z.output<typeof apiEnvSchema>;

export function loadApiEnv(source?: Record<string, string | undefined>): ApiEnv {
  return source ? loadEnv(apiEnvSchema, source) : loadEnv(apiEnvSchema);
}
