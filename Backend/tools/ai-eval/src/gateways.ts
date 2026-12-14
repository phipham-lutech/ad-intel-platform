import {
  createLlmGateway,
  DefaultLlmGateway,
  EVALUATION_EXPLAIN_PROMPT_VERSION,
  InMemoryLlmLedger,
  validateConfig,
} from "@adintel/llm-gateway";

import { behaviorFor, FakeProvider } from "./fake-provider";

import type { EvalCase } from "./cases";
import type { FakeBehavior } from "./fake-provider";
import type { CaseGateway } from "./runner";
import type { LlmGatewayConfig, LlmProvider, LlmPurposeConfig } from "@adintel/llm-gateway";

const DAILY_BUDGET_USD = "5";

function purposeConfig(promptVersion: string): LlmPurposeConfig {
  return { provider: "gemini", model: "fake-model", temperature: 0.1, maxTokens: 2048, promptVersion };
}

// The fake provider has no real prices: the cost column of a fake run is only tokens times these made-up rates.
const FAKE_CONFIG: LlmGatewayConfig = {
  purposes: {
    EVALUATION_EXPLAIN: purposeConfig(EVALUATION_EXPLAIN_PROMPT_VERSION),
    INSIGHT_DRAFT: purposeConfig("insight-v1"),
    CREATIVE_ATTRIBUTES: purposeConfig("attrs-v1"),
  },
  pricing: { "gemini:fake-model": { inputUsdPerMillionTokens: "0.30", outputUsdPerMillionTokens: "2.50" } },
};

// Never calls a network: every case gets its own scripted provider behind the real gateway, ledger and verifier.
export function fakeGateways(
  plan: (index: number) => FakeBehavior = behaviorFor,
  onProvider: (provider: FakeProvider) => void = () => undefined,
): (evalCase: EvalCase, index: number) => CaseGateway {
  const ledger = new InMemoryLlmLedger();
  ledger.setDailyLimit("EVALUATION_EXPLAIN", "1000");
  return (evalCase, index) => {
    const provider = new FakeProvider(evalCase, plan(index));
    onProvider(provider);
    const gateway = new DefaultLlmGateway({
      config: FAKE_CONFIG,
      adapters: [provider],
      runs: ledger,
      budgets: ledger,
    });
    return { gateway, runLog: gateway, promptVersion: EVALUATION_EXPLAIN_PROMPT_VERSION };
  };
}

export interface LiveGatewayOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly budgetUsd?: string;
  readonly fetch?: typeof fetch;
}

// Real providers. The model ids and prices come from LLM_GATEWAY_CONFIG_JSON on purpose: a price guessed here would
// make the cost column wrong without any sign of it.
export function liveGateways(options: LiveGatewayOptions): (evalCase: EvalCase, index: number) => CaseGateway {
  const { env } = options;
  const raw = env.LLM_GATEWAY_CONFIG_JSON;
  if (raw === undefined || raw === "") {
    throw new Error("A live run needs LLM_GATEWAY_CONFIG_JSON (models and prices, see the llm-gateway config).");
  }
  const parsed = validateConfig(JSON.parse(raw) as LlmGatewayConfig);
  const apiKeys: Partial<Record<LlmProvider, string>> = {};
  if (env.GEMINI_API_KEY !== undefined && env.GEMINI_API_KEY !== "") apiKeys.gemini = env.GEMINI_API_KEY;
  if (env.OPENAI_API_KEY !== undefined && env.OPENAI_API_KEY !== "") apiKeys.openai = env.OPENAI_API_KEY;
  if (Object.keys(apiKeys).length === 0) {
    throw new Error("A live run needs GEMINI_API_KEY or OPENAI_API_KEY in the environment.");
  }
  // The prompt text is fixed by the code, so the version the report is grouped by is too.
  const config: LlmGatewayConfig = {
    ...parsed,
    purposes: {
      ...parsed.purposes,
      EVALUATION_EXPLAIN: { ...parsed.purposes.EVALUATION_EXPLAIN, promptVersion: EVALUATION_EXPLAIN_PROMPT_VERSION },
    },
  };
  const ledger = new InMemoryLlmLedger();
  ledger.setDailyLimit("EVALUATION_EXPLAIN", options.budgetUsd ?? DAILY_BUDGET_USD);
  const gateway = createLlmGateway({
    config,
    apiKeys,
    runs: ledger,
    budgets: ledger,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  return () => ({ gateway, runLog: gateway, promptVersion: EVALUATION_EXPLAIN_PROMPT_VERSION });
}
