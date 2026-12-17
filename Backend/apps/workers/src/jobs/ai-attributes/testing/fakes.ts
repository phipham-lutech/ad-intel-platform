import {
  DefaultLlmGateway,
  InMemoryLlmLedger,
  LlmProviderError,
  type LlmGatewayConfig,
  type LlmProviderAdapter,
  type ProviderCallParams,
  type ProviderCallResult,
} from "@adintel/llm-gateway";

import type { AiAttributeCandidate, ThumbnailFetcher } from "../types";

export const FAKE_CONFIG: LlmGatewayConfig = {
  purposes: {
    EVALUATION_EXPLAIN: {
      provider: "gemini",
      model: "fake-model",
      temperature: 0,
      maxTokens: 512,
      promptVersion: "explain-v1",
    },
    INSIGHT_DRAFT: {
      provider: "gemini",
      model: "fake-model",
      temperature: 0,
      maxTokens: 512,
      promptVersion: "insight-v1",
    },
    CREATIVE_ATTRIBUTES: {
      provider: "gemini",
      model: "fake-model",
      temperature: 0,
      maxTokens: 512,
      promptVersion: "attrs-v2",
    },
  },
  pricing: { "gemini:fake-model": { inputUsdPerMillionTokens: "0.30", outputUsdPerMillionTokens: "2.50" } },
};

// Each call costs 100000 input tokens = 0.03 USD with the prices above.
export const COST_PER_CALL_USD = "0.030000";

export type ScriptedAnswer =
  { attributes: { attribute: string; value: string; confidence: number }[]; summary_vi?: string | null } | "http500";

export class ScriptedProvider implements LlmProviderAdapter {
  readonly provider = "gemini" as const;
  readonly calls: ProviderCallParams[] = [];
  answer: ScriptedAnswer = { attributes: [] };

  call(params: ProviderCallParams): Promise<ProviderCallResult> {
    this.calls.push(params);
    if (this.answer === "http500") return Promise.reject(new LlmProviderError("HTTP_5XX", 503));
    const text = JSON.stringify({ summary_vi: null, ...this.answer });
    return Promise.resolve({ text, inputTokens: 100_000, outputTokens: 0 });
  }
}

export interface GatewayRig {
  gateway: DefaultLlmGateway;
  provider: ScriptedProvider;
  ledger: InMemoryLlmLedger;
}

export function gatewayRig(dailyLimitUsd: string | null): GatewayRig {
  const provider = new ScriptedProvider();
  const ledger = new InMemoryLlmLedger();
  if (dailyLimitUsd !== null) ledger.setDailyLimit("CREATIVE_ATTRIBUTES", dailyLimitUsd);
  const gateway = new DefaultLlmGateway({ config: FAKE_CONFIG, adapters: [provider], runs: ledger, budgets: ledger });
  return { gateway, provider, ledger };
}

export const okThumbnail: ThumbnailFetcher = () => Promise.resolve({ mimeType: "image/png", dataBase64: "AAAA" });

export function candidate(id: string, overrides: Partial<AiAttributeCandidate> = {}): AiAttributeCandidate {
  return {
    creativeId: id,
    displayName: `ad-${id}`,
    mediaKind: "image",
    spendUsd: "250.000000",
    isLabelCandidate: false,
    thumbnailUrl: `https://cdn.example/${id}.png`,
    wanted: ["format", "hook_type", "hook_seconds"],
    ...overrides,
  };
}
