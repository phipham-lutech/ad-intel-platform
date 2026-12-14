import { runAiAttributes, type AiAttributesDeps } from "./ai-attributes";

import type { AiAttributesOutcome } from "./types";

export const AI_ATTRIBUTES_QUEUE = "ai-attributes";

export { DEFAULT_AI_ATTRIBUTES_CONFIG, runAiAttributes } from "./ai-attributes";
export type { AiAttributesDeps } from "./ai-attributes";
export { loadAiAttributesConfig } from "./config";
export { PgAiAttributeStore } from "./pg-ai-attribute-store";
export { APPLY_MIN_THOUSANDTHS, QUEUE_MIN_THOUSANDTHS, applyConfidencePolicy, bandOf } from "./policy";
export { createThumbnailFetcher, ThumbnailError } from "./thumbnail";
export type * from "./types";

// Handler for the "tick" job of the ai-attributes queue: pass it as `tick` to WorkerRuntime.startQueueWorker.
export function createAiAttributesTick(deps: AiAttributesDeps): () => Promise<AiAttributesOutcome> {
  return () => runAiAttributes(deps);
}
