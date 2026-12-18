import { AdsManagementVideoAnalysisClient } from "./client";
import { loadVideoAnalysisMinSpend } from "./config";
import { PgVideoAnalysisStore } from "./pg-store";
import { createVideoAnalysisTick, type VideoAnalysisLogger } from "./requests";

import type { VideoAnalysisOutcome } from "./types";
import type { AdsManagementSettingsSource } from "../../pullers/ads-management/settings-source";
import type { Pool } from "pg";

export { AdsManagementVideoAnalysisClient, VIDEO_ANALYSES_PATH, metaAccountId } from "./client";
export type { RequestResult, StatusResult, VideoAnalysisApi, VideoAnalysisRequest } from "./client";
export { DEFAULT_MIN_SPEND_USD, loadVideoAnalysisMinSpend } from "./config";
export { PgVideoAnalysisStore } from "./pg-store";
export {
  MAX_POLLS_PER_TICK,
  MAX_REQUESTS_PER_TICK,
  SPEND_WINDOW_DAYS,
  VIDEO_ANALYSIS_JOB,
  checkRecord,
  createVideoAnalysisTick,
} from "./requests";
export type { VideoAnalysisDeps, VideoAnalysisLogger } from "./requests";
export type * from "./types";

// Runs every 15 minutes as a named job on the enrichment-sync queue, next to the feed it depends on.
export const VIDEO_ANALYSIS_EVERY_MS = 15 * 60_000;

export function liveVideoAnalysisTick(
  pool: Pool,
  settings: AdsManagementSettingsSource,
  source: Record<string, string | undefined>,
  logger: VideoAnalysisLogger,
): () => Promise<VideoAnalysisOutcome> {
  return createVideoAnalysisTick({
    settings,
    api: (current) => new AdsManagementVideoAnalysisClient(current),
    store: new PgVideoAnalysisStore(pool),
    minSpendUsd: loadVideoAnalysisMinSpend(source),
    logger,
  });
}
