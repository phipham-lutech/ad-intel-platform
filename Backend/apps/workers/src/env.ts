import { loadEnv, optionalEnv } from "@adintel/shared";
import { z } from "zod";

export const workersEnvSchema = z.object({
  WORKERS_HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(3001),
  REDIS_URL: optionalEnv(z.string().min(1)),
  METRICS_TOKEN: optionalEnv(z.string().min(16)),
});

export type WorkersEnv = z.output<typeof workersEnvSchema>;

export function loadWorkersEnv(source?: Record<string, string | undefined>): WorkersEnv {
  return source ? loadEnv(workersEnvSchema, source) : loadEnv(workersEnvSchema);
}
