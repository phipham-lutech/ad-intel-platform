import { resolveRange } from "../../../components/filters";

import type { Schemas } from "../../../api/client";

export const ADMIN_ID = "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b01";

export const SETTINGS_PERMISSIONS = [
  "connections.view",
  "connections.manage",
  "formulas.view",
  "formulas.manage",
  "fx.view",
  "fx.override",
] as const;

const id = (suffix: string): string => `5d9e0a31-7b2c-4e8f-a1c4-9f3b6d2e${suffix}`;

export const SEED_LLM_KEYS: Schemas["LlmKey"][] = [
  {
    id: id("1001"),
    provider: "gemini",
    label: "Gemini chính",
    key_last4: "a1b2",
    model: "gemini-2.5-flash",
    status: "active",
    cooldown_until: null,
    last_error_code: null,
    last_tested_at: "2026-12-19T09:15:00+07:00",
    rpm_limit: 60,
    tpm_limit: 1_000_000,
    rpd_limit: 1500,
    used_today: 412,
    created_at: "2026-12-10T09:00:00+07:00",
    updated_at: "2026-12-19T09:15:00+07:00",
  },
  {
    id: id("1002"),
    provider: "gemini",
    label: "Gemini dự phòng nhóm marketing",
    key_last4: "c3d4",
    model: "gemini-2.5-flash",
    status: "cooling",
    cooldown_until: "2026-12-20T14:30:00+07:00",
    last_error_code: "quota_minute",
    last_tested_at: null,
    rpm_limit: 60,
    tpm_limit: 1_000_000,
    rpd_limit: 1500,
    used_today: 1480,
    created_at: "2026-12-11T09:00:00+07:00",
    updated_at: "2026-12-20T14:20:00+07:00",
  },
  {
    id: id("1003"),
    provider: "openai",
    label: "OpenAI thử nghiệm",
    key_last4: "e5f6",
    model: "gpt-5.1-mini",
    status: "error",
    cooldown_until: null,
    last_error_code: "invalid_key",
    last_tested_at: "2026-12-18T16:40:00+07:00",
    rpm_limit: 60,
    tpm_limit: 150_000,
    rpd_limit: 10_000,
    used_today: 0,
    created_at: "2026-12-12T09:00:00+07:00",
    updated_at: "2026-12-18T16:40:00+07:00",
  },
  {
    id: id("1004"),
    provider: "anthropic",
    label: "Claude gateway nhóm A",
    key_last4: "9z8y",
    model: "claude-sonnet-5-5",
    status: "inactive",
    cooldown_until: null,
    last_error_code: null,
    last_tested_at: null,
    rpm_limit: 50,
    tpm_limit: 400_000,
    rpd_limit: 5000,
    used_today: 0,
    created_at: "2026-12-13T09:00:00+07:00",
    updated_at: "2026-12-13T09:00:00+07:00",
  },
];

export const SEED_CREDENTIALS: Schemas["Credential"][] = [
  {
    id: id("0001"),
    provider: "meta",
    kind: "system_user_token",
    label: "Meta system user VN",
    status: "active",
    last_error_code: null,
    last_error_at: null,
    rotated_at: "2026-12-01T10:20:00+07:00",
    created_at: "2026-11-02T09:00:00+07:00",
  },
  {
    id: id("0002"),
    provider: "google",
    kind: "service_account",
    label: "Google Ads MCC",
    status: "error",
    last_error_code: "GOOGLE_KEY_REJECTED",
    last_error_at: "2026-12-19T08:15:00+07:00",
    rotated_at: null,
    created_at: "2026-11-02T09:05:00+07:00",
  },
  {
    id: id("0003"),
    provider: "adjust",
    kind: "api_token",
    label: "Adjust workspace",
    status: "active",
    last_error_code: null,
    last_error_at: null,
    rotated_at: null,
    created_at: "2026-11-02T09:10:00+07:00",
  },
  {
    id: id("0004"),
    provider: "gemini",
    kind: "api_key",
    label: "Gemini API key",
    status: "active",
    last_error_code: null,
    last_error_at: null,
    rotated_at: null,
    created_at: "2026-12-18T15:00:00+07:00",
  },
];

export const SEED_LLM_MODELS: Schemas["LlmModelOption"][] = [
  {
    provider: "gemini",
    model: "gemini-2.5-flash",
    input_usd_per_million_tokens: "0.30",
    output_usd_per_million_tokens: "2.50",
  },
  {
    provider: "openai",
    model: "gpt-4.1-mini",
    input_usd_per_million_tokens: "0.40",
    output_usd_per_million_tokens: "1.60",
  },
  {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    input_usd_per_million_tokens: "0.10",
    output_usd_per_million_tokens: "0.50",
  },
  {
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    input_usd_per_million_tokens: "2",
    output_usd_per_million_tokens: "10",
  },
  {
    provider: "anthropic",
    model: "claude-opus-5-5",
    input_usd_per_million_tokens: "4",
    output_usd_per_million_tokens: "20",
  },
  {
    provider: "anthropic",
    model: "claude-fable-5-2",
    input_usd_per_million_tokens: "8",
    output_usd_per_million_tokens: "40",
  },
];

// INSIGHT_DRAFT goes to Claude while only Gemini has a credential, so the page shows its warning.
export const SEED_AI_PURPOSE_SETTINGS = (): Schemas["AiPurposeSetting"][] => [
  {
    purpose: "EVALUATION_EXPLAIN",
    provider: null,
    model: null,
    effort: null,
    fallback_provider: null,
    fallback_model: null,
    daily_budget_usd: null,
    updated_at: null,
  },
  {
    purpose: "INSIGHT_DRAFT",
    provider: "anthropic",
    model: "claude-sonnet-5-5",
    effort: "low",
    fallback_provider: "gemini",
    fallback_model: "gemini-2.5-flash",
    daily_budget_usd: "5",
    updated_at: "2026-12-18T15:30:00+07:00",
  },
  {
    purpose: "CREATIVE_ATTRIBUTES",
    provider: "gemini",
    model: "gemini-2.5-flash",
    effort: null,
    fallback_provider: null,
    fallback_model: null,
    daily_budget_usd: "5",
    updated_at: "2026-12-18T15:30:00+07:00",
  },
];

export const SEED_AD_ACCOUNTS: Schemas["AdAccount"][] = [
  {
    id: id("1001"),
    platform: "meta",
    external_id: "act_1234567890",
    name: "LT Games VN 01",
    currency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
    is_tracked: true,
    credential_id: id("0001"),
    last_seen_spend_at: "2026-12-13T08:00:00+07:00",
    platform_status: "active",
    platform_status_reason: null,
    status_checked_at: "2026-12-13T08:00:00+07:00",
  },
  {
    id: id("1002"),
    platform: "meta",
    external_id: "act_9876543210",
    name: "LT Games SEA 02",
    currency: "USD",
    timezone: "Asia/Bangkok",
    is_tracked: false,
    credential_id: id("0001"),
    last_seen_spend_at: "2026-12-12T21:00:00+07:00",
    platform_status: "active",
    platform_status_reason: null,
    status_checked_at: "2026-12-13T08:00:00+07:00",
  },
  {
    id: id("1003"),
    platform: "google",
    external_id: "123-456-7890",
    name: "Block Jewel UAC",
    currency: "VND",
    timezone: "Asia/Ho_Chi_Minh",
    is_tracked: true,
    credential_id: id("0002"),
    last_seen_spend_at: "2026-12-12T23:00:00+07:00",
    platform_status: "active",
    platform_status_reason: null,
    status_checked_at: "2026-12-13T08:00:00+07:00",
  },
  {
    id: id("1004"),
    platform: "tiktok",
    external_id: "7012345678901",
    name: "FitPlan TikTok",
    currency: "USD",
    timezone: "Asia/Ho_Chi_Minh",
    is_tracked: false,
    credential_id: null,
    last_seen_spend_at: null,
    platform_status: "unknown",
    platform_status_reason: null,
    status_checked_at: null,
  },
  {
    id: id("1005"),
    platform: "meta",
    external_id: "act_5550001112",
    name: "LT Games Old 03",
    currency: "USD",
    timezone: "Asia/Bangkok",
    is_tracked: false,
    credential_id: id("0001"),
    last_seen_spend_at: null,
    platform_status: "inactive",
    platform_status_reason: "META_ACCOUNT_STATUS_2",
    status_checked_at: "2026-12-13T08:00:00+07:00",
  },
];

export const SEED_NAMING: Schemas["NamingConvention"][] = [
  {
    id: id("2001"),
    ad_account_id: id("1001"),
    version: 1,
    separator: "_",
    fields: [
      { attribute: "format", position: 1 },
      { attribute: "concept", position: 2 },
    ],
    status: "retired",
    created_at: "2026-11-02T09:30:00+07:00",
  },
  {
    id: id("2002"),
    ad_account_id: id("1001"),
    version: 2,
    separator: "_",
    fields: [
      { attribute: "format", position: 1 },
      { attribute: "concept", position: 2 },
      { attribute: "aspect_ratio", position: 3 },
    ],
    status: "active",
    created_at: "2026-11-20T14:00:00+07:00",
  },
];

export const SEED_FORMULAS = (): Schemas["FormulaVersion"][] => [
  {
    id: id("3001"),
    app_id: null,
    os: null,
    weights: { rev: "0.35", acq: "0.20", conv: "0.15", ret: "0.10", stab: "0.10", trust: "0.10" },
    thresholds: {
      winner_min_days_android: 7,
      winner_min_days_ios: 10,
      winner_min_spend_usd: "2500",
      winner_min_installs: 400,
      min_coverage: "90",
      min_data_trust: "82",
      min_good_time_ratio: "68",
      good_score: "70",
    },
    status: "active",
    created_by: ADMIN_ID,
    activated_at: "2026-11-02T09:40:00+07:00",
  },
  {
    id: id("3002"),
    app_id: "7c1a0b52-3d2e-4f6a-9b81-0a5e4d3c2b11",
    os: "ios",
    weights: { rev: "0.40", acq: "0.20", conv: "0.10", ret: "0.10", stab: "0.10", trust: "0.10" },
    thresholds: {
      winner_min_days_android: 7,
      winner_min_days_ios: 12,
      winner_min_spend_usd: "3000",
      winner_min_installs: 500,
      min_coverage: "90",
      min_data_trust: "85",
      min_good_time_ratio: "68",
      good_score: "72",
    },
    status: "draft",
    created_by: ADMIN_ID,
    activated_at: null,
  },
];

const DAY_MS = 86_400_000;

export const seedFxRates = (now: Date = new Date()): Schemas["FxRate"][] => {
  const { to } = resolveRange("90d", now);
  const last = Date.parse(`${to}T00:00:00Z`);
  const rates: Schemas["FxRate"][] = [];
  for (let offset = 0; offset < 40; offset += 1) {
    const day = new Date(last - offset * DAY_MS).toISOString().slice(0, 10);
    const provisional = offset === 0;
    rates.push({
      rate_date: day,
      source_currency: "USD",
      target_currency: "VND",
      rate: (25_400 + ((offset * 37) % 90)).toFixed(4),
      provider: offset % 9 === 4 ? "open_er_api" : "vietcombank",
      is_override: offset === 6,
      provisional,
      fetched_at: `${day}T00:05:00+07:00`,
    });
    if (offset < 12) {
      rates.push({
        rate_date: day,
        source_currency: "USD",
        target_currency: "THB",
        rate: (34.2 + (offset % 5) * 0.07).toFixed(4),
        provider: "open_er_api",
        is_override: false,
        provisional,
        fetched_at: `${day}T00:05:00+07:00`,
      });
    }
  }
  return rates;
};

export const SEED_UNMAPPED = (): Schemas["CampaignRow"][] => {
  const empty: Schemas["Metric"] = { pending: true, value: null };
  const seeds: [string, string, Schemas["Os"]][] = [
    ["BS_AND_VN_AEO_1212", "meta", "android"],
    ["BJ_IOS_SEA_VO_1130", "google", "ios"],
    ["FP_AND_TH_INSTALL_1201", "tiktok", "android"],
  ];
  return seeds.map(([name, platform, os], index) => ({
    id: id(`400${String(index)}`),
    name,
    platform,
    os,
    app_id: null,
    app_name: null,
    cpi: empty,
    roas_d7: empty,
    gates: [],
    label: null,
    opportunity: null,
    platform_only: false,
    score: null,
    spend: "0.0000",
  }));
};
