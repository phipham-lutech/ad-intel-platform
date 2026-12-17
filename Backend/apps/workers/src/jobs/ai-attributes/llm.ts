import {
  createLlmGateway,
  type AiBudgetStore,
  type AiRunStore,
  type LlmGateway,
  type LlmProvider,
} from "@adintel/llm-gateway";

import { gatewayConfigFor, type AiInsightsLogger } from "../ai-insights";
import { CREATIVE_ATTRIBUTES_PROMPT_VERSION } from "./prompt";

import type { AiAttributesEnv } from "./config";
import type { LlmGatewayConfig } from "@adintel/llm-gateway";

type GatewayEnv = Pick<AiAttributesEnv, "GEMINI_API_KEY" | "OPENAI_API_KEY" | "LLM_GATEWAY_CONFIG_JSON">;

const PROVIDER_ORDER: readonly LlmProvider[] = ["gemini", "openai"];

// Gemini 2.5 counts its thinking tokens against maxOutputTokens, so the default leaves room for 11 Attributes and the
// summary after the model thinks.
const DEFAULT_MAX_TOKENS = 2048;

// Same models, pricing and explicit-config handling as the ai-insights job. The CREATIVE_ATTRIBUTES prompt text is
// fixed by this build, so its version is too: the re-claim rule compares stored versions with it.
export function attributesGatewayConfig(
  env: Pick<GatewayEnv, "LLM_GATEWAY_CONFIG_JSON">,
  providers: readonly [LlmProvider, ...LlmProvider[]],
  logger?: AiInsightsLogger,
): LlmGatewayConfig {
  const base = gatewayConfigFor(env, providers, logger);
  const purpose = base.purposes.CREATIVE_ATTRIBUTES;
  if (env.LLM_GATEWAY_CONFIG_JSON !== undefined && purpose.promptVersion !== CREATIVE_ATTRIBUTES_PROMPT_VERSION) {
    logger?.warn(
      `LLM_GATEWAY_CONFIG_JSON sets CREATIVE_ATTRIBUTES promptVersion "${purpose.promptVersion}"; ` +
        `using "${CREATIVE_ATTRIBUTES_PROMPT_VERSION}", the version of the prompt this build sends`,
    );
  }
  const maxTokens = env.LLM_GATEWAY_CONFIG_JSON === undefined ? DEFAULT_MAX_TOKENS : purpose.maxTokens;
  return {
    ...base,
    purposes: {
      ...base.purposes,
      CREATIVE_ATTRIBUTES: { ...purpose, maxTokens, promptVersion: CREATIVE_ATTRIBUTES_PROMPT_VERSION },
    },
  };
}

// null when neither GEMINI_API_KEY nor OPENAI_API_KEY is set: the job then stays off instead of failing every tick.
export function createAttributesGateway(
  store: AiRunStore & AiBudgetStore,
  env: GatewayEnv,
  logger?: AiInsightsLogger,
): LlmGateway | null {
  const apiKeys: Partial<Record<LlmProvider, string>> = {
    ...(env.GEMINI_API_KEY === undefined ? {} : { gemini: env.GEMINI_API_KEY }),
    ...(env.OPENAI_API_KEY === undefined ? {} : { openai: env.OPENAI_API_KEY }),
  };
  const [first, ...rest] = PROVIDER_ORDER.filter((provider) => apiKeys[provider] !== undefined);
  if (first === undefined) return null;
  return createLlmGateway({
    config: attributesGatewayConfig(env, [first, ...rest], logger),
    apiKeys,
    runs: store,
    budgets: store,
    ...(logger === undefined ? {} : { logger }),
  });
}
