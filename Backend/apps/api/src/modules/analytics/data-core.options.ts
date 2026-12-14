import { loadApiEnv } from "../../env";

import type { DataCoreOptions } from "./data-core.client";

export function dataCoreOptionsFromEnv(source?: Record<string, string | undefined>): DataCoreOptions {
  const env = loadApiEnv(source);
  return {
    baseUrl: env.DATA_CORE_URL === undefined ? null : env.DATA_CORE_URL.replace(/\/+$/, ""),
    token: env.DATA_CORE_INTERNAL_TOKEN ?? null,
    timeoutMs: env.DATA_CORE_TIMEOUT_MS,
  };
}
