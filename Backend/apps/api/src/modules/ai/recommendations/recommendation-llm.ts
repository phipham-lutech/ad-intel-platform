import {
  defaultLlmGatewayConfig,
  emptyLlmSettingsSource,
  EVALUATION_EXPLAIN_PROMPT_VERSION,
  RefreshingLlmGateway,
  type AiBudgetStore,
  type AiRunStore,
  type LlmCredentials,
  type LlmGateway,
  type LlmGatewayConfig,
  type LlmKeyStore,
  type LlmProvider,
  type LlmSettingsSource,
  type VerifierRunLog,
} from "@adintel/llm-gateway";
import { Logger } from "@nestjs/common";

import type { ApiEnv } from "../../../env";

export const RECOMMENDATION_LLM = Symbol("RECOMMENDATION_LLM");

export interface RecommendationLlm {
  readonly gateway: LlmGateway;
  readonly runLog: VerifierRunLog;
}

function defaultConfig(providers: readonly [LlmProvider, ...LlmProvider[]]): LlmGatewayConfig {
  return defaultLlmGatewayConfig(providers, {
    EVALUATION_EXPLAIN: { promptVersion: EVALUATION_EXPLAIN_PROMPT_VERSION, maxTokens: 2048 },
    // Not used by this module; AI-004 and AI-005 set their own prompt versions where they call the gateway.
    INSIGHT_DRAFT: { promptVersion: "insight-v1", maxTokens: 1024 },
    CREATIVE_ATTRIBUTES: { promptVersion: "attrs-v1", maxTokens: 512 },
  });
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

// The EVALUATION_EXPLAIN prompt text is fixed by the code, so its version is too: ai_runs.prompt_version must name the
// prompt actually sent. A model chosen in Settings (ai_purpose_settings) overrides the provider and model of this base.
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

export function envLlmCredentials(env: Pick<ApiEnv, "GEMINI_API_KEY" | "OPENAI_API_KEY">): LlmCredentials {
  return {
    ...(env.GEMINI_API_KEY === undefined ? {} : { gemini: env.GEMINI_API_KEY }),
    ...(env.OPENAI_API_KEY === undefined ? {} : { openai: env.OPENAI_API_KEY }),
  };
}

// Keys and models come from Settings (credentials, ai_purpose_settings) re-read at most once a minute, with the env
// keys and LLM_GATEWAY_CONFIG_JSON as the fallback. Without any key generate() answers AI_CONFIG_INVALID.
export function createRecommendationLlm(
  store: AiRunStore & AiBudgetStore,
  env: ApiEnv,
  settings: LlmSettingsSource = emptyLlmSettingsSource,
  keys?: LlmKeyStore,
): RecommendationLlm {
  const gateway = new RefreshingLlmGateway({
    source: settings,
    envCredentials: envLlmCredentials(env),
    baseConfig: (providers) => gatewayConfigFor(env, providers),
    runs: store,
    budgets: store,
    logger: nestLogger("LlmGateway"),
    ...(keys === undefined ? {} : { keys }),
  });
  return { gateway, runLog: gateway };
}
