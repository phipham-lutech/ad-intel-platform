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
  DATA_CORE_URL: z.url().optional(),
  DATA_CORE_INTERNAL_TOKEN: z.string().min(1).optional(),
  DATA_CORE_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(10_000),
  GEMINI_API_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  // Full LlmGatewayConfig as JSON (purposes and pricing); the built-in defaults apply when it is absent.
  LLM_GATEWAY_CONFIG_JSON: z.string().min(1).optional(),
});

export type ApiEnv = z.output<typeof apiEnvSchema>;

export function loadApiEnv(source?: Record<string, string | undefined>): ApiEnv {
  return source ? loadEnv(apiEnvSchema, source) : loadEnv(apiEnvSchema);
}
