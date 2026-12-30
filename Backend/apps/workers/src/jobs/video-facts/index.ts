import { readFile } from "node:fs/promises";

import { SqlLlmStore } from "@adintel/llm-gateway";
import { GraphApiClient, type FetchLike } from "@adintel/platform-clients";

import { loadVideoFactsConfig } from "./config";
import { createVideoFactsGateway } from "./llm";
import { makeProxy, probeMedia, resolveMetaVideoSource, sceneCuts, sweepTempDir, videoFactsTempDir } from "./media";
import { PgVideoFactsStore } from "./pg-store";
import { runVideoFacts, type VideoFactsMedia } from "./run";
import { SqlCredentialSource } from "../../pullers/meta/sql-ports";
import { loadAiAttributesEnv } from "../ai-attributes/config";
import { llmKeyStore, llmSettingsSource } from "../ai-insights";

import type { VideoFactsOutcome } from "./types";
import type { Pool } from "pg";

export const VIDEO_FACTS_QUEUE = "video-facts";

export { loadVideoFactsConfig } from "./config";
export { createVideoFactsGateway, videoFactsGatewayConfig, VIDEO_FACTS_PROMPT_VERSION } from "./llm";
export { PgVideoFactsStore } from "./pg-store";
export { runVideoFacts } from "./run";
export type { VideoFactsDeps, VideoFactsMedia } from "./run";
export type * from "./types";

// Streaming a 3 minute video into its 480p proxy takes seconds on Meta's CDN; two minutes is the hard stop.
const PROXY_TIMEOUT_MS = 120_000;
// A proxy older than this was left by a worker that died before it could delete it.
const STALE_PROXY_MS = 60 * 60_000;

export interface VideoFactsLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface VideoFactsIdle {
  readonly status: "idle";
  readonly reason: "no_llm_provider";
}

// The real Meta, ffmpeg and disk behind the tick. The original video never lands on disk: ffmpeg reads Meta's URL and
// writes only the proxy, which the tick deletes in a finally and the sweep removes if the process died first.
export function liveVideoFactsMedia(logger: VideoFactsLogger, metaFetch?: FetchLike): VideoFactsMedia {
  const dir = videoFactsTempDir();
  const graph = new GraphApiClient({ logger, ...(metaFetch === undefined ? {} : { fetch: metaFetch }) });
  return {
    resolveSource: (credential, videoId) => resolveMetaVideoSource({ graph, credential }, videoId),
    makeProxy: (sourceUrl) => makeProxy(sourceUrl, { dir, timeoutMs: PROXY_TIMEOUT_MS }),
    probe: (path) => probeMedia(path),
    sceneCuts: (path) => sceneCuts(path),
    read: (path) => readFile(path),
    sweep: () => sweepTempDir(dir, STALE_PROXY_MS),
  };
}

// The video-facts tick wired to Postgres, the LLM gateway (keys, models and budget from Settings, like ai-attributes)
// and Meta. While no provider key exists anywhere the tick idles, and it starts within a minute of a key being saved.
export function liveVideoFactsTick(
  pool: Pool,
  source: Record<string, string | undefined>,
  decrypt: (stored: string) => string,
  logger: VideoFactsLogger,
  metaFetch?: FetchLike,
): () => Promise<VideoFactsOutcome> {
  const gateway = createVideoFactsGateway(
    new SqlLlmStore(pool),
    loadAiAttributesEnv(source),
    logger,
    llmSettingsSource(pool, source),
    llmKeyStore(pool, source),
  );
  const deps = {
    store: new PgVideoFactsStore(pool),
    gateway,
    credentials: new SqlCredentialSource(pool, decrypt),
    media: liveVideoFactsMedia(logger, metaFetch),
    config: loadVideoFactsConfig(source),
    warn: (message: string) => {
      logger.warn(message);
    },
  };
  let idleNoticed = false;
  return async () => {
    if (!(await gateway.configured())) {
      if (!idleNoticed) {
        logger.warn("video-facts idle: no LLM provider key in Settings, the AI key pool or GEMINI/OPENAI_API_KEY");
      }
      idleNoticed = true;
      return { status: "idle", reason: "no_llm_provider" };
    }
    idleNoticed = false;
    const outcome = await runVideoFacts(deps);
    if (outcome.analyzed + outcome.reused + outcome.failed + outcome.swept > 0 || outcome.stopped !== null) {
      logger.info(`video-facts tick ${JSON.stringify(outcome)}`);
    }
    return outcome;
  };
}
