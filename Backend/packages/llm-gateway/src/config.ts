import { z } from "zod";

import { parseMicroUsd } from "./decimal";
import { LlmConfigError } from "./errors";
import { LLM_EFFORTS, LLM_PROVIDERS, LLM_PURPOSES } from "./types";

import type { LlmEffort, LlmProvider, LlmPurpose } from "./types";

// ADR 0015: Gemini and OpenAI keep temperature <= 0.2; Anthropic takes no temperature and is steered by effort.
export const MAX_LLM_TEMPERATURE = 0.2;

const priceSchema = z.string().refine((value) => parseMicroUsd(value) !== null, "giá phải là chuỗi decimal không âm");

const modelRefSchema = z.object({
  provider: z.enum(LLM_PROVIDERS),
  model: z.string().min(1),
});

const purposeConfigSchema = z.object({
  provider: z.enum(LLM_PROVIDERS),
  model: z.string().min(1),
  fallback: modelRefSchema.optional(),
  temperature: z.number().min(0).max(MAX_LLM_TEMPERATURE).optional(),
  effort: z.enum(LLM_EFFORTS).optional(),
  maxTokens: z.number().int().positive(),
  promptVersion: z.string().min(1),
});

const configSchema = z.object({
  purposes: z.object({
    EVALUATION_EXPLAIN: purposeConfigSchema,
    INSIGHT_DRAFT: purposeConfigSchema,
    CREATIVE_ATTRIBUTES: purposeConfigSchema,
  }),
  pricing: z.record(
    z.string(),
    z.object({ inputUsdPerMillionTokens: priceSchema, outputUsdPerMillionTokens: priceSchema }),
  ),
});

export interface LlmModelRef {
  readonly provider: LlmProvider;
  readonly model: string;
}

export interface LlmPurposeConfig extends LlmModelRef {
  readonly fallback?: LlmModelRef;
  // Sent to Gemini and OpenAI only.
  readonly temperature?: number;
  // Sent to Anthropic only, whether it is the main model or the fallback.
  readonly effort?: LlmEffort;
  readonly maxTokens: number;
  readonly promptVersion: string;
}

export interface LlmModelPrice {
  readonly inputUsdPerMillionTokens: string;
  readonly outputUsdPerMillionTokens: string;
}

export interface LlmGatewayConfig {
  readonly purposes: Readonly<Record<LlmPurpose, LlmPurposeConfig>>;
  // Khóa `${provider}:${model}`; mọi model được dùng phải có giá để tính cost_usd.
  readonly pricing: Readonly<Record<string, LlmModelPrice>>;
}

export function pricingKey(ref: LlmModelRef): string {
  return `${ref.provider}:${ref.model}`;
}

export function validateConfig(config: LlmGatewayConfig): LlmGatewayConfig {
  const parsed = configSchema.safeParse(config);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => `${issue.path.map(String).join(".")}: ${issue.message}`);
    throw new LlmConfigError(`Cấu hình LlmGateway không hợp lệ:\n${lines.join("\n")}`);
  }
  for (const purpose of LLM_PURPOSES) {
    const entry = config.purposes[purpose];
    const refs = entry.fallback === undefined ? [entry] : [entry, entry.fallback];
    for (const ref of refs) {
      if (config.pricing[pricingKey(ref)] === undefined) {
        throw new LlmConfigError(`Thiếu giá cho ${pricingKey(ref)} (purpose ${purpose}).`);
      }
    }
    if (entry.fallback !== undefined && pricingKey(entry.fallback) === pricingKey(entry)) {
      throw new LlmConfigError(`Fallback của ${purpose} trùng provider chính.`);
    }
    if (entry.effort !== undefined && !refs.some((ref) => ref.provider === "anthropic")) {
      throw new LlmConfigError(`effort của ${purpose} chỉ dùng cho provider anthropic.`);
    }
  }
  return config;
}
