import {
  createLlmGateway,
  LlmConfigError,
  type AiBudgetStore,
  type AiRunStore,
  type LlmGateway,
  type LlmGatewayConfig,
  type LlmModelRef,
  type LlmProvider,
  type LlmPurposeConfig,
  type VerifierRunLog,
} from "@adintel/llm-gateway";

import { INSIGHT_DRAFT_PROMPT_VERSION } from "./prompt";

import type { AiInsightsLogger } from "./ai-insights-job";
import type { AiInsightsEnv } from "./config";

export interface InsightLlm {
  readonly gateway: LlmGateway;
  readonly runLog: VerifierRunLog;
}

// Order of preference when both keys exist: Gemini first, OpenAI as the fallback.
const PROVIDER_ORDER: readonly LlmProvider[] = ["gemini", "openai"];
const DEFAULT_MODELS: Readonly<Record<LlmProvider, string>> = { gemini: "gemini-2.5-flash", openai: "gpt-4.1-mini" };
const LOW_TEMPERATURE = 0.1;

// USD per million tokens. Confirm against the provider price list before relying on cost_usd.
const DEFAULT_PRICING: LlmGatewayConfig["pricing"] = {
  "gemini:gemini-2.5-flash": { inputUsdPerMillionTokens: "0.30", outputUsdPerMillionTokens: "2.50" },
  "openai:gpt-4.1-mini": { inputUsdPerMillionTokens: "0.40", outputUsdPerMillionTokens: "1.60" },
};

class UnconfiguredLlm implements LlmGateway, VerifierRunLog {
  generate(): never {
    throw new LlmConfigError("Chưa cấu hình GEMINI_API_KEY hoặc OPENAI_API_KEY cho workers.");
  }

  recordVerifierResult(): Promise<void> {
    return Promise.resolve();
  }
}

function modelRef(provider: LlmProvider): LlmModelRef {
  return { provider, model: DEFAULT_MODELS[provider] };
}

function defaultConfig(providers: readonly [LlmProvider, ...LlmProvider[]]): LlmGatewayConfig {
  const [primary, fallback] = providers;
  const route = (promptVersion: string, maxTokens: number): LlmPurposeConfig => ({
    ...modelRef(primary),
    ...(fallback === undefined ? {} : { fallback: modelRef(fallback) }),
    temperature: LOW_TEMPERATURE,
    maxTokens,
    promptVersion,
  });
  return {
    purposes: {
      // Not used by this job; the API and the attribute job set their own prompt versions where they call the gateway.
      EVALUATION_EXPLAIN: route("eval-explain-v1", 2048),
      INSIGHT_DRAFT: route(INSIGHT_DRAFT_PROMPT_VERSION, 1024),
      CREATIVE_ATTRIBUTES: route("attrs-v1", 512),
    },
    pricing: DEFAULT_PRICING,
  };
}

// The INSIGHT_DRAFT prompt text is fixed by the code, so its version is too: ai_runs.prompt_version must name the
// prompt actually sent, whatever an explicit config says.
export function gatewayConfigFor(
  env: Pick<AiInsightsEnv, "LLM_GATEWAY_CONFIG_JSON">,
  providers: readonly [LlmProvider, ...LlmProvider[]],
  logger?: AiInsightsLogger,
): LlmGatewayConfig {
  if (env.LLM_GATEWAY_CONFIG_JSON === undefined) return defaultConfig(providers);
  const parsed = JSON.parse(env.LLM_GATEWAY_CONFIG_JSON) as LlmGatewayConfig;
  const draft = parsed.purposes.INSIGHT_DRAFT;
  if (draft.promptVersion !== INSIGHT_DRAFT_PROMPT_VERSION) {
    logger?.warn(
      `LLM_GATEWAY_CONFIG_JSON sets INSIGHT_DRAFT promptVersion "${draft.promptVersion}"; ` +
        `using "${INSIGHT_DRAFT_PROMPT_VERSION}", the version of the prompt this build sends`,
    );
  }
  return {
    ...parsed,
    purposes: { ...parsed.purposes, INSIGHT_DRAFT: { ...draft, promptVersion: INSIGHT_DRAFT_PROMPT_VERSION } },
  };
}

export function createInsightLlm(
  store: AiRunStore & AiBudgetStore,
  env: Pick<AiInsightsEnv, "GEMINI_API_KEY" | "OPENAI_API_KEY" | "LLM_GATEWAY_CONFIG_JSON">,
  logger?: AiInsightsLogger,
): InsightLlm {
  const apiKeys: Partial<Record<LlmProvider, string>> = {
    ...(env.GEMINI_API_KEY === undefined ? {} : { gemini: env.GEMINI_API_KEY }),
    ...(env.OPENAI_API_KEY === undefined ? {} : { openai: env.OPENAI_API_KEY }),
  };
  const available = PROVIDER_ORDER.filter((provider) => apiKeys[provider] !== undefined);
  const [first, ...rest] = available;
  if (first === undefined) {
    const unconfigured = new UnconfiguredLlm();
    return { gateway: unconfigured, runLog: unconfigured };
  }
  const gateway = createLlmGateway({
    config: gatewayConfigFor(env, [first, ...rest], logger),
    apiKeys,
    runs: store,
    budgets: store,
    ...(logger === undefined ? {} : { logger }),
  });
  return { gateway, runLog: gateway };
}
