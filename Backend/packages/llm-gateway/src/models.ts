import { pricingKey } from "./config";

import type { LlmGatewayConfig, LlmModelPrice, LlmModelRef, LlmPurposeConfig } from "./config";
import type { LlmEffort, LlmProvider, LlmPurpose } from "./types";

export interface LlmModelInfo extends LlmModelRef, LlmModelPrice {}

// USD per million tokens (input/output). Gemini and OpenAI as before; Claude from the Anthropic models overview of
// 2026-12 (docs/research/2026-12-18-video-analysis-and-claude-gateway.md, B2). Haiku 5.5 is listed "from", so its
// price is the lower bound. Confirm against the provider price list before relying on cost_usd.
export const LLM_MODEL_CATALOG: readonly LlmModelInfo[] = [
  {
    provider: "gemini",
    model: "gemini-2.5-flash",
    inputUsdPerMillionTokens: "0.30",
    outputUsdPerMillionTokens: "2.50",
  },
  {
    provider: "gemini_gateway",
    model: "gemini-2.5-flash",
    inputUsdPerMillionTokens: "0.30",
    outputUsdPerMillionTokens: "2.50",
  },
  { provider: "openai", model: "gpt-4.1-mini", inputUsdPerMillionTokens: "0.40", outputUsdPerMillionTokens: "1.60" },
  {
    provider: "anthropic",
    model: "claude-haiku-5-5",
    inputUsdPerMillionTokens: "0.10",
    outputUsdPerMillionTokens: "0.50",
  },
  { provider: "anthropic", model: "claude-sonnet-5-5", inputUsdPerMillionTokens: "2", outputUsdPerMillionTokens: "10" },
  { provider: "anthropic", model: "claude-opus-5-5", inputUsdPerMillionTokens: "4", outputUsdPerMillionTokens: "20" },
  { provider: "anthropic", model: "claude-fable-5-2", inputUsdPerMillionTokens: "8", outputUsdPerMillionTokens: "40" },
];

export const DEFAULT_LLM_MODELS: Readonly<Record<LlmProvider, string>> = {
  gemini: "gemini-2.5-flash",
  gemini_gateway: "gemini-2.5-flash",
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-5-5",
};

// Low effort keeps the answers of the verified purposes steady and cheap (ADR 0015).
export const DEFAULT_ANTHROPIC_EFFORT: LlmEffort = "low";
export const DEFAULT_LLM_TEMPERATURE = 0.1;

// Preference when no purpose setting names a provider: Gemini, then OpenAI, then Claude.
export const LLM_PROVIDER_ORDER: readonly LlmProvider[] = ["gemini", "gemini_gateway", "openai", "anthropic"];

const PRICE_SCALE = 1_000_000;

function microOf(price: string): number {
  return Math.round(Number(price) * PRICE_SCALE);
}

// A model id outside the catalog (typed by an admin) is priced like the most expensive catalog model, so the daily
// budget stops it early rather than late.
const CEILING_PRICE: LlmModelPrice = LLM_MODEL_CATALOG.reduce<LlmModelPrice>(
  (highest, entry) => ({
    inputUsdPerMillionTokens:
      microOf(entry.inputUsdPerMillionTokens) > microOf(highest.inputUsdPerMillionTokens)
        ? entry.inputUsdPerMillionTokens
        : highest.inputUsdPerMillionTokens,
    outputUsdPerMillionTokens:
      microOf(entry.outputUsdPerMillionTokens) > microOf(highest.outputUsdPerMillionTokens)
        ? entry.outputUsdPerMillionTokens
        : highest.outputUsdPerMillionTokens,
  }),
  { inputUsdPerMillionTokens: "0", outputUsdPerMillionTokens: "0" },
);

export function isCatalogModel(ref: LlmModelRef): boolean {
  return LLM_MODEL_CATALOG.some((entry) => entry.provider === ref.provider && entry.model === ref.model);
}

export function priceOf(ref: LlmModelRef): LlmModelPrice {
  const entry = LLM_MODEL_CATALOG.find((item) => item.provider === ref.provider && item.model === ref.model);
  if (entry === undefined) return CEILING_PRICE;
  return {
    inputUsdPerMillionTokens: entry.inputUsdPerMillionTokens,
    outputUsdPerMillionTokens: entry.outputUsdPerMillionTokens,
  };
}

export function catalogPricing(): Record<string, LlmModelPrice> {
  return Object.fromEntries(LLM_MODEL_CATALOG.map((entry) => [pricingKey(entry), priceOf(entry)]));
}

export interface LlmPurposeDefaults {
  readonly promptVersion: string;
  readonly maxTokens: number;
}

function defaultRef(provider: LlmProvider): LlmModelRef {
  return { provider, model: DEFAULT_LLM_MODELS[provider] };
}

// Built-in routing for the providers that have a key: the first is the main model, the second the fallback.
export function defaultLlmGatewayConfig(
  providers: readonly [LlmProvider, ...LlmProvider[]],
  purposes: Readonly<Record<LlmPurpose, LlmPurposeDefaults>>,
): LlmGatewayConfig {
  const [primary, fallback] = providers;
  const usesAnthropic = primary === "anthropic" || fallback === "anthropic";
  const route = (defaults: LlmPurposeDefaults): LlmPurposeConfig => ({
    ...defaultRef(primary),
    ...(fallback === undefined ? {} : { fallback: defaultRef(fallback) }),
    temperature: DEFAULT_LLM_TEMPERATURE,
    ...(usesAnthropic ? { effort: DEFAULT_ANTHROPIC_EFFORT } : {}),
    maxTokens: defaults.maxTokens,
    promptVersion: defaults.promptVersion,
  });
  return {
    purposes: {
      EVALUATION_EXPLAIN: route(purposes.EVALUATION_EXPLAIN),
      INSIGHT_DRAFT: route(purposes.INSIGHT_DRAFT),
      CREATIVE_ATTRIBUTES: route(purposes.CREATIVE_ATTRIBUTES),
    },
    pricing: catalogPricing(),
  };
}
