import {
  defaultLlmGatewayConfig,
  emptyLlmSettingsSource,
  RefreshingLlmGateway,
  SqlLlmKeyStore,
  SqlLlmSettingsSource,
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
import { SecretCipher } from "@adintel/platform-clients";

import { INSIGHT_DRAFT_PROMPT_VERSION } from "./prompt";

import type { AiInsightsLogger } from "./ai-insights-job";
import type { AiInsightsEnv } from "./config";
import type { Pool } from "pg";

export interface InsightLlm {
  readonly gateway: LlmGateway;
  readonly runLog: VerifierRunLog;
  // Whether any provider key exists, in Settings, the AI key pool or the env.
  configured(): Promise<boolean>;
}

function defaultConfig(providers: readonly [LlmProvider, ...LlmProvider[]]): LlmGatewayConfig {
  return defaultLlmGatewayConfig(providers, {
    // Not used by this job; the API and the attribute job set their own prompt versions where they call the gateway.
    EVALUATION_EXPLAIN: { promptVersion: "eval-explain-v1", maxTokens: 2048 },
    INSIGHT_DRAFT: { promptVersion: INSIGHT_DRAFT_PROMPT_VERSION, maxTokens: 1024 },
    CREATIVE_ATTRIBUTES: { promptVersion: "attrs-v1", maxTokens: 512 },
  });
}

// The INSIGHT_DRAFT prompt text is fixed by the code, so its version is too: ai_runs.prompt_version must name the
// prompt actually sent, whatever an explicit config says. A model chosen in Settings overrides provider and model only.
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

export function envLlmCredentials(env: Pick<AiInsightsEnv, "GEMINI_API_KEY" | "OPENAI_API_KEY">): LlmCredentials {
  return {
    ...(env.GEMINI_API_KEY === undefined ? {} : { gemini: env.GEMINI_API_KEY }),
    ...(env.OPENAI_API_KEY === undefined ? {} : { openai: env.OPENAI_API_KEY }),
  };
}

// LLM keys saved in Settings are decrypted with the CREDENTIAL_ENCRYPTION_KEY the api encrypts them with; without it
// only ai_purpose_settings is read and the env keys apply.
export function llmSettingsSource(
  pool: Pick<Pool, "query">,
  source: Record<string, string | undefined>,
): LlmSettingsSource {
  const key = source.CREDENTIAL_ENCRYPTION_KEY;
  const cipher = key === undefined || key === "" ? null : new SecretCipher(key);
  return new SqlLlmSettingsSource(pool, cipher === null ? null : (stored) => cipher.decrypt(stored));
}

// Keys in the AI key pool (llm_keys, ADR 0016) are decrypted with the same CREDENTIAL_ENCRYPTION_KEY. Without it the
// pool cannot be read, so the gateway sees no pooled provider.
export function llmKeyStore(
  pool: Pick<Pool, "query">,
  source: Record<string, string | undefined>,
): LlmKeyStore | undefined {
  const key = source.CREDENTIAL_ENCRYPTION_KEY;
  if (key === undefined || key === "") return undefined;
  const cipher = new SecretCipher(key);
  return new SqlLlmKeyStore(pool, (stored) => cipher.decrypt(stored));
}

// Keys and models come from Settings (credentials, ai_purpose_settings) re-read at most once a minute, with the env
// keys and LLM_GATEWAY_CONFIG_JSON as the fallback. Without any key generate() rejects with AI_CONFIG_INVALID.
export function createInsightLlm(
  store: AiRunStore & AiBudgetStore,
  env: Pick<AiInsightsEnv, "GEMINI_API_KEY" | "OPENAI_API_KEY" | "LLM_GATEWAY_CONFIG_JSON">,
  logger?: AiInsightsLogger,
  settings: LlmSettingsSource = emptyLlmSettingsSource,
  keys?: LlmKeyStore,
): InsightLlm {
  const gateway = new RefreshingLlmGateway({
    source: settings,
    envCredentials: envLlmCredentials(env),
    baseConfig: (providers) => gatewayConfigFor(env, providers, logger),
    runs: store,
    budgets: store,
    ...(logger === undefined ? {} : { logger }),
    ...(keys === undefined ? {} : { keys }),
  });
  return { gateway, runLog: gateway, configured: () => gateway.configured() };
}
