import { SqlLlmStore } from "@adintel/llm-gateway";

import { llmKeyStore, llmSettingsSource } from "../ai-insights";
import { runAiAttributes, type AiAttributesDeps } from "./ai-attributes";
import { loadAiAttributesConfig, loadAiAttributesEnv } from "./config";
import { createAttributesGateway } from "./llm";
import { PgAiAttributeStore } from "./pg-ai-attribute-store";
import { createThumbnailFetcher } from "./thumbnail";

import type { AiAttributesOutcome } from "./types";
import type { Pool } from "pg";

export const AI_ATTRIBUTES_QUEUE = "ai-attributes";

export { DEFAULT_AI_ATTRIBUTES_CONFIG, runAiAttributes } from "./ai-attributes";
export type { AiAttributesDeps } from "./ai-attributes";
export { loadAiAttributesConfig, loadAiAttributesEnv } from "./config";
export type { AiAttributesEnv } from "./config";
export { attributesGatewayConfig, createAttributesGateway } from "./llm";
export { PgAiAttributeStore } from "./pg-ai-attribute-store";
export {
  APPLY_MIN_THOUSANDTHS,
  QUEUE_MIN_THOUSANDTHS,
  THUMBNAIL_MAX_THOUSANDTHS,
  applyConfidencePolicy,
  bandOf,
} from "./policy";
export { CREATIVE_ATTRIBUTES_PROMPT_VERSION, THUMBNAIL_PROMPT_VERSION, VIDEO_FACTS_PROMPT_VERSION } from "./prompt";
export { PACE_FAST_ABOVE_CUTS_PER_10S, PACE_SLOW_BELOW_CUTS_PER_10S, paceBucketOf } from "./video-facts";
export { createThumbnailFetcher, isInternalAddress, ThumbnailError } from "./thumbnail";
export type * from "./types";

// Handler for the "tick" job of the ai-attributes queue: pass it as `tick` to WorkerRuntime.startQueueWorker.
export function createAiAttributesTick(deps: AiAttributesDeps): () => Promise<AiAttributesOutcome> {
  return () => runAiAttributes(deps);
}

export interface AiAttributesLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface AiAttributesIdle {
  readonly idle: "no_llm_provider";
}

// The ai-attributes tick wired to Postgres, the LLM gateway (ai_runs and ai_budgets in Postgres, keys and models from
// Settings or env) and the thumbnail fetcher that refuses internal hosts. While no provider key exists anywhere the
// tick idles, and it starts labelling within a minute of a key being saved in Settings.
export function liveAiAttributesTick(
  pool: Pool,
  source: Record<string, string | undefined>,
  logger: AiAttributesLogger,
): () => Promise<AiAttributesOutcome | AiAttributesIdle> {
  const settings = llmSettingsSource(pool, source);
  const gateway = createAttributesGateway(
    new SqlLlmStore(pool),
    loadAiAttributesEnv(source),
    logger,
    settings,
    llmKeyStore(pool, source),
  );
  let idleNoticed = false;
  const deps: AiAttributesDeps = {
    store: new PgAiAttributeStore(pool),
    gateway,
    fetchThumbnail: createThumbnailFetcher(),
    config: loadAiAttributesConfig(source),
    warn: (message) => {
      logger.warn(message);
    },
  };
  return async () => {
    if (!(await gateway.configured())) {
      if (!idleNoticed) {
        logger.warn("ai-attributes idle: no LLM provider key in Settings, the AI key pool or GEMINI/OPENAI_API_KEY");
      }
      idleNoticed = true;
      return { idle: "no_llm_provider" };
    }
    idleNoticed = false;
    const outcome = await runAiAttributes(deps);
    logger.info(`ai-attributes tick ${JSON.stringify(outcome)}`);
    return outcome;
  };
}
