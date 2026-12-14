import {
  createLlmGateway,
  EVALUATION_EXPLAIN_PROMPT_VERSION,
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
import { Logger } from "@nestjs/common";

import type { ApiEnv } from "../../../env";

export const RECOMMENDATION_LLM = Symbol("RECOMMENDATION_LLM");

export interface RecommendationLlm {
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
    throw new LlmConfigError("Chưa cấu hình GEMINI_API_KEY hoặc OPENAI_API_KEY cho API.");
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
      EVALUATION_EXPLAIN: route(EVALUATION_EXPLAIN_PROMPT_VERSION, 2048),
      // Not used by this module; AI-004 and AI-005 set their own prompt versions where they call the gateway.
      INSIGHT_DRAFT: route("insight-v1", 1024),
      CREATIVE_ATTRIBUTES: route("attrs-v1", 512),
    },
    pricing: DEFAULT_PRICING,
  };
}

function nestLogger(name: string): { info(message: string): void; warn(message: string): void } {
  const logger = new Logger(name);
  return {
    info: (message) => {
      logger.log(message);
    },
    warn: (message) => {
      logger.warn(message);
    },
  };
}

// An explicit config is validated by the gateway constructor; a bad one stops the API at start. The EVALUATION_EXPLAIN
// prompt text is fixed by the code, so its version is too: ai_runs.prompt_version must name the prompt actually sent.
export function gatewayConfigFor(env: ApiEnv, providers: readonly [LlmProvider, ...LlmProvider[]]): LlmGatewayConfig {
  if (env.LLM_GATEWAY_CONFIG_JSON === undefined) return defaultConfig(providers);
  const parsed = JSON.parse(env.LLM_GATEWAY_CONFIG_JSON) as LlmGatewayConfig;
  const explain = parsed.purposes.EVALUATION_EXPLAIN;
  if (explain.promptVersion !== EVALUATION_EXPLAIN_PROMPT_VERSION) {
    new Logger("RecommendationLlm").warn(
      `LLM_GATEWAY_CONFIG_JSON sets EVALUATION_EXPLAIN promptVersion "${explain.promptVersion}"; ` +
        `using "${EVALUATION_EXPLAIN_PROMPT_VERSION}", the version of the prompt this build sends`,
    );
  }
  return {
    ...parsed,
    purposes: {
      ...parsed.purposes,
      EVALUATION_EXPLAIN: { ...explain, promptVersion: EVALUATION_EXPLAIN_PROMPT_VERSION },
    },
  };
}

export function createRecommendationLlm(store: AiRunStore & AiBudgetStore, env: ApiEnv): RecommendationLlm {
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
    config: gatewayConfigFor(env, [first, ...rest]),
    apiKeys,
    runs: store,
    budgets: store,
    logger: nestLogger("LlmGateway"),
  });
  return { gateway, runLog: gateway };
}
