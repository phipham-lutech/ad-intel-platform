import {
  emptyLlmSettingsSource,
  RefreshingLlmGateway,
  type AiBudgetStore,
  type AiRunStore,
  type LlmGatewayConfig,
  type LlmKeyStore,
  type LlmProvider,
  type LlmSettingsSource,
} from "@adintel/llm-gateway";

import { envLlmCredentials, gatewayConfigFor, type AiInsightsLogger } from "../ai-insights";
import { VIDEO_FACTS_VERSION } from "./facts";

import type { AiAttributesEnv } from "../ai-attributes/config";

type GatewayEnv = Pick<AiAttributesEnv, "GEMINI_API_KEY" | "OPENAI_API_KEY" | "LLM_GATEWAY_CONFIG_JSON">;

// The facts JSON of a 3 minute video runs to a few thousand tokens and Gemini counts its thinking tokens against the
// limit, so this is well above the 2048 of an Attribute answer.
const MAX_TOKENS = 16384;
// A 480p video of up to three minutes is sent inline and read with its audio: the default 60 s is too short for it.
export const VIDEO_REQUEST_TIMEOUT_MS = 150_000;
export const VIDEO_FACTS_PROMPT_VERSION = `video-facts-v${String(VIDEO_FACTS_VERSION)}`;

// The facts are asked under the CREATIVE_ATTRIBUTES purpose: same route, key pool and daily budget as the Attributes
// the facts feed, and the Settings → AI models table needs no new row. Only the prompt version and token limit
// differ, and the run ledger records the version, so the two kinds of call stay apart there. The route must lead with
// Gemini (or the Gemini gateway): the other providers refuse video, and the call then falls through to the next
// target.
export function videoFactsGatewayConfig(
  env: Pick<GatewayEnv, "LLM_GATEWAY_CONFIG_JSON">,
  providers: readonly [LlmProvider, ...LlmProvider[]],
  logger?: AiInsightsLogger,
): LlmGatewayConfig {
  const base = gatewayConfigFor(env, providers, logger);
  const purpose = base.purposes.CREATIVE_ATTRIBUTES;
  return {
    ...base,
    purposes: {
      ...base.purposes,
      CREATIVE_ATTRIBUTES: { ...purpose, maxTokens: MAX_TOKENS, promptVersion: VIDEO_FACTS_PROMPT_VERSION },
    },
  };
}

export function createVideoFactsGateway(
  store: AiRunStore & AiBudgetStore,
  env: GatewayEnv,
  logger?: AiInsightsLogger,
  settings: LlmSettingsSource = emptyLlmSettingsSource,
  keys?: LlmKeyStore,
): RefreshingLlmGateway {
  return new RefreshingLlmGateway({
    source: settings,
    envCredentials: envLlmCredentials(env),
    baseConfig: (providers) => videoFactsGatewayConfig(env, providers, logger),
    runs: store,
    budgets: store,
    timeoutMs: VIDEO_REQUEST_TIMEOUT_MS,
    ...(logger === undefined ? {} : { logger }),
    ...(keys === undefined ? {} : { keys }),
  });
}
