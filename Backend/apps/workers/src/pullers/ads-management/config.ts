import { loadEnv } from "@adintel/shared";
import { z } from "zod";

const DEFAULT_PAGE_SIZE = 200;
const MAX_PAGE_SIZE = 500;
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_PAGES_PER_RUN = 100;

// An env file line like `ADS_MANAGEMENT_URL=` yields an empty string, which must count as unset.
const blankAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

export const adsManagementEnvSchema = z.object({
  ADS_MANAGEMENT_ENABLED: z.stringbool().default(false),
  ADS_MANAGEMENT_URL: z.preprocess(blankAsUnset, z.url().optional()),
  ADS_MANAGEMENT_API_KEY: z.preprocess(blankAsUnset, z.string().min(1).optional()),
  ADS_MANAGEMENT_PAGE_SIZE: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  ADS_MANAGEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(DEFAULT_TIMEOUT_MS),
  ADS_MANAGEMENT_MAX_PAGES_PER_RUN: z.coerce.number().int().min(1).max(10_000).default(DEFAULT_MAX_PAGES_PER_RUN),
});

export interface AdsManagementTuning {
  pageSize: number;
  timeoutMs: number;
  maxPagesPerRun: number;
}

export interface AdsManagementSettings extends AdsManagementTuning {
  baseUrl: string;
  apiKey: string;
}

export type AdsManagementConfig = { enabled: false } | ({ enabled: true } & AdsManagementSettings);

function loadAdsManagementEnv(source?: Record<string, string | undefined>) {
  return source ? loadEnv(adsManagementEnvSchema, source) : loadEnv(adsManagementEnvSchema);
}

// Paging and timeouts always come from the env, whichever connection (Settings credential or env) is used.
export function loadAdsManagementTuning(source?: Record<string, string | undefined>): AdsManagementTuning {
  const env = loadAdsManagementEnv(source);
  return {
    pageSize: env.ADS_MANAGEMENT_PAGE_SIZE,
    timeoutMs: env.ADS_MANAGEMENT_TIMEOUT_MS,
    maxPagesPerRun: env.ADS_MANAGEMENT_MAX_PAGES_PER_RUN,
  };
}

export function loadAdsManagementConfig(source?: Record<string, string | undefined>): AdsManagementConfig {
  const env = loadAdsManagementEnv(source);
  if (!env.ADS_MANAGEMENT_ENABLED) {
    return { enabled: false };
  }
  if (env.ADS_MANAGEMENT_URL === undefined || env.ADS_MANAGEMENT_API_KEY === undefined) {
    throw new Error(
      "Invalid environment configuration:\nADS_MANAGEMENT_URL and ADS_MANAGEMENT_API_KEY are required when " +
        "ADS_MANAGEMENT_ENABLED is true",
    );
  }
  return {
    enabled: true,
    baseUrl: env.ADS_MANAGEMENT_URL,
    apiKey: env.ADS_MANAGEMENT_API_KEY,
    pageSize: env.ADS_MANAGEMENT_PAGE_SIZE,
    timeoutMs: env.ADS_MANAGEMENT_TIMEOUT_MS,
    maxPagesPerRun: env.ADS_MANAGEMENT_MAX_PAGES_PER_RUN,
  };
}
