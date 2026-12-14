import { createLogger, secretsFromEnv, type Logger } from "@adintel/shared";

export function createApiLogger(): Logger {
  return createLogger({ service: "api", secrets: secretsFromEnv(process.env) });
}
