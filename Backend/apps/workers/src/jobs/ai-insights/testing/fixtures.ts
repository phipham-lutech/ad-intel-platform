import { DefaultLlmGateway, InMemoryLlmLedger } from "@adintel/llm-gateway";

import { INSIGHT_DRAFT_PROMPT_VERSION } from "../prompt";

import type { LiftRow } from "../types";
import type {
  LlmGatewayConfig,
  LlmProvider,
  LlmProviderAdapter,
  ProviderCallParams,
  ProviderCallResult,
} from "@adintel/llm-gateway";

export const APP_A = "3eb19f4b-6a5d-4c8e-8faa-4b5c6d7e8f90";
export const APP_B = "7c6d5e4f-3a2b-4c1d-9e8f-0a1b2c3d4e5f";
export const DAY = "2026-12-14";

// A Lift whose interval is entirely above 1 unless overridden.
export function liftRow(overrides: Partial<LiftRow> = {}): LiftRow {
  return {
    computedOn: DAY,
    basis: "mmp",
    appId: APP_A,
    os: "android",
    platformCode: "meta",
    cohortAge: "d7",
    attribute: "hook_type",
    value: "question",
    withN: 34,
    withoutN: 112,
    winRateWith: "0.32350",
    winRateWithout: "0.22770",
    lift: "1.420700",
    ciLow: "1.051200",
    ciHigh: "1.920400",
    ...overrides,
  };
}

// The same Lift with an interval that contains 1.
export function noisyLiftRow(overrides: Partial<LiftRow> = {}): LiftRow {
  return liftRow({ lift: "1.120000", ciLow: "0.840000", ciHigh: "1.490000", ...overrides });
}

// A Lift whose interval is entirely below 1.
export function weakLiftRow(overrides: Partial<LiftRow> = {}): LiftRow {
  return liftRow({
    value: "text_overlay",
    winRateWith: "0.11000",
    winRateWithout: "0.25000",
    lift: "0.440000",
    ciLow: "0.210000",
    ciHigh: "0.870000",
    ...overrides,
  });
}

export const TEST_LLM_CONFIG: LlmGatewayConfig = {
  purposes: {
    EVALUATION_EXPLAIN: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      temperature: 0.1,
      maxTokens: 2048,
      promptVersion: "eval-explain-v1",
    },
    INSIGHT_DRAFT: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      temperature: 0.1,
      maxTokens: 1024,
      promptVersion: INSIGHT_DRAFT_PROMPT_VERSION,
    },
    CREATIVE_ATTRIBUTES: {
      provider: "gemini",
      model: "gemini-2.5-flash",
      temperature: 0.1,
      maxTokens: 512,
      promptVersion: "attrs-v1",
    },
  },
  pricing: { "gemini:gemini-2.5-flash": { inputUsdPerMillionTokens: "0.30", outputUsdPerMillionTokens: "2.50" } },
};

// Stands in for Gemini: replies in order, or fails when a reply is an Error.
export class ScriptedAdapter implements LlmProviderAdapter {
  readonly provider: LlmProvider = "gemini";
  readonly calls: ProviderCallParams[] = [];

  constructor(private readonly replies: unknown[]) {}

  call(params: ProviderCallParams): Promise<ProviderCallResult> {
    this.calls.push(params);
    const reply = this.replies.shift();
    if (reply instanceof Error) return Promise.reject(reply);
    return Promise.resolve({ text: JSON.stringify(reply), inputTokens: 1200, outputTokens: 300 });
  }
}

export interface TestGateway {
  gateway: DefaultLlmGateway;
  ledger: InMemoryLlmLedger;
  adapter: ScriptedAdapter;
}

export function testGateway(replies: unknown[], dailyBudgetUsd: string | null = "5"): TestGateway {
  const adapter = new ScriptedAdapter(replies);
  const ledger = new InMemoryLlmLedger();
  if (dailyBudgetUsd !== null) ledger.setDailyLimit("INSIGHT_DRAFT", dailyBudgetUsd);
  const gateway = new DefaultLlmGateway({
    config: TEST_LLM_CONFIG,
    adapters: [adapter],
    runs: ledger,
    budgets: ledger,
  });
  return { gateway, ledger, adapter };
}

export function draft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    statement_code: "attribute_value_outperforms",
    attribute: "hook_type",
    value: "question",
    evidence_ids: ["E1"],
    text_vi: "Creative có Hook dạng question có Lift 1,42 so với Creative không có.",
    ...overrides,
  };
}
