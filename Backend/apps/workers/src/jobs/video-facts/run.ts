import { createHash } from "node:crypto";

import { LlmBudgetExceededError, LlmUnavailableError, type LlmGateway } from "@adintel/llm-gateway";

import {
  assembleVideoFacts,
  VIDEO_FACTS_MAX_DURATION_MS,
  VIDEO_FACTS_VERSION,
  videoFactsOutputSchema,
  videoFactsPrompt,
  VideoFactsShapeError,
} from "./facts";
import { asCredential } from "../../runtime/credential-requests";

import type { VideoFactsConfig } from "./config";
import type { VideoCandidate, VideoFactsFailure, VideoFactsOutcome, VideoFactsStop, VideoFactsStore } from "./types";
import type { MetaCredential } from "@adintel/platform-clients";

export const SPEND_WINDOW_DAYS = 30;
export const MAX_CONSECUTIVE_PROVIDER_FAILURES = 2;

const DAY_MS = 24 * 60 * 60 * 1000;
const PROXY_MIME_TYPE = "video/mp4";

export interface VideoCredentialSource {
  load(
    credentialId: string,
  ): Promise<{ status: "active"; credential: MetaCredential } | { status: "unusable"; reason: string }>;
}

export type SourceResult =
  | { kind: "ok"; url: string; durationMs: number | null }
  | { kind: "failed"; error: "not_permitted" | "source_unavailable" }
  | { kind: "retry"; reason: string };

export type ProxyResult =
  | { kind: "ok"; path: string; bytes: number; cleanup(): Promise<void> }
  | { kind: "failed"; error: "timeout" | "unsupported_codec" | "source_unavailable" }
  | { kind: "skipped"; reason: "no_ffmpeg" };

export interface MediaInfo {
  durationMs: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

// Everything that touches Meta, ffmpeg and the disk, so the tick can be tested without any of them. A probe or scene
// scan that cannot read the proxy throws; the tick reports that as an unsupported codec.
export interface VideoFactsMedia {
  resolveSource(credential: MetaCredential, videoId: string): Promise<SourceResult>;
  makeProxy(sourceUrl: string): Promise<ProxyResult>;
  probe(path: string): Promise<MediaInfo>;
  sceneCuts(path: string): Promise<number[]>;
  read(path: string): Promise<Buffer>;
  sweep(): Promise<{ removed: number }>;
}

export interface VideoFactsDeps {
  store: VideoFactsStore;
  gateway: LlmGateway;
  credentials: VideoCredentialSource;
  media: VideoFactsMedia;
  config: VideoFactsConfig;
  clock?: () => Date;
  warn?: (message: string) => void;
}

type Step =
  | { kind: "ready"; reused: boolean }
  | { kind: "failed" }
  | { kind: "skipped" }
  | { kind: "stop"; reason: VideoFactsStop };

function spendSince(now: Date): string {
  return new Date(now.getTime() - (SPEND_WINDOW_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
}

// Only the model's own output failing is the video's fault; any other failure is the provider's.
const OUTPUT_FAILURES = new Set(["OUTPUT_TRUNCATED", "OUTPUT_REFUSED", "OUTPUT_NOT_JSON", "OUTPUT_SCHEMA_MISMATCH"]);

function failureOf(error: LlmUnavailableError): VideoFactsFailure | null {
  const reasons = error.failures.map((failure) => failure.reason);
  if (reasons.length > 0 && reasons.every((reason) => OUTPUT_FAILURES.has(reason))) return "model_error";
  if (reasons.length > 0 && reasons.every((reason) => reason === "TIMEOUT")) return "timeout";
  return null;
}

// One tick: take the highest-spend Meta videos without facts, stream each from Meta into a 480p proxy on disk, ask the
// model for its facts, store them and delete the proxy. Problems of the provider, of Meta or of the machine end the
// tick and are retried by the next one; a problem of one video is stored as its failure. Nothing here logs a URL, a
// token or text of a video.
export async function runVideoFacts(deps: VideoFactsDeps): Promise<Extract<VideoFactsOutcome, { status: "ran" }>> {
  const clock = deps.clock ?? (() => new Date());
  const warn = deps.warn ?? (() => undefined);
  const { store, media } = deps;
  const outcome = { analyzed: 0, reused: 0, failed: 0, skipped: 0, swept: 0, stopped: null as VideoFactsStop | null };
  outcome.swept = (await media.sweep()).removed;

  const now = clock();
  const candidates = await store.candidates({
    minSpendUsd: deps.config.minSpendUsd,
    spendSince: spendSince(now),
    now,
    limit: deps.config.maxPerTick,
  });
  let providerFailures = 0;

  async function fail(candidate: VideoCandidate, error: VideoFactsFailure): Promise<Step> {
    await store.saveFailed(candidate, error, clock());
    return { kind: "failed" };
  }

  async function analyze(candidate: VideoCandidate, proxy: Extract<ProxyResult, { kind: "ok" }>): Promise<Step> {
    let info: MediaInfo;
    let cuts: number[];
    let bytes: Buffer;
    try {
      info = await media.probe(proxy.path);
      if (info.durationMs > VIDEO_FACTS_MAX_DURATION_MS) return await fail(candidate, "too_long");
      bytes = await media.read(proxy.path);
      cuts = await media.sceneCuts(proxy.path);
    } catch {
      return fail(candidate, "unsupported_codec");
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const same = await store.findReadyBySha(sha256, VIDEO_FACTS_VERSION);
    if (same !== null) {
      await store.saveReady(candidate, { facts: same, sha256, at: clock() });
      return { kind: "ready", reused: true };
    }
    try {
      const generated = await deps.gateway.generate({
        purpose: "CREATIVE_ATTRIBUTES",
        input: {
          user: videoFactsPrompt(info.durationMs),
          videos: [{ mimeType: PROXY_MIME_TYPE, dataBase64: bytes.toString("base64") }],
        },
        schema: videoFactsOutputSchema(info.durationMs),
      });
      providerFailures = 0;
      const facts = assembleVideoFacts({
        described: generated.output,
        input: {
          kind: "proxy",
          width: info.width,
          height: info.height,
          fps: info.fps,
          duration_ms: info.durationMs,
          has_audio: info.hasAudio,
          bytes: proxy.bytes,
        },
        cutsMs: cuts,
        model: { provider: generated.usage.provider, model: generated.usage.model },
        analyzedAt: clock(),
      });
      await store.saveReady(candidate, { facts, sha256, at: clock() });
      return { kind: "ready", reused: false };
    } catch (error) {
      if (error instanceof VideoFactsShapeError) return fail(candidate, "model_error");
      if (error instanceof LlmBudgetExceededError) return { kind: "stop", reason: "budget_exhausted" };
      if (!(error instanceof LlmUnavailableError)) throw error;
      const own = failureOf(error);
      if (own !== null) return fail(candidate, own);
      warn(`video-facts video=${candidate.videoId} provider unavailable`);
      providerFailures += 1;
      return providerFailures >= MAX_CONSECUTIVE_PROVIDER_FAILURES
        ? { kind: "stop", reason: "provider_unavailable" }
        : { kind: "skipped" };
    }
  }

  async function process(candidate: VideoCandidate): Promise<Step> {
    const lookup = await deps.credentials.load(candidate.credentialId);
    if (lookup.status !== "active") {
      warn(`video-facts video=${candidate.videoId} Meta credential is ${lookup.reason}`);
      return { kind: "skipped" };
    }
    const source = await asCredential(candidate.credentialId, () =>
      media.resolveSource(lookup.credential, candidate.videoId),
    );
    if (source.kind === "retry") {
      warn(`video-facts video=${candidate.videoId} Meta unavailable (${source.reason})`);
      return { kind: "stop", reason: "meta_unavailable" };
    }
    if (source.kind === "failed") return fail(candidate, source.error);
    if (source.durationMs !== null && source.durationMs > VIDEO_FACTS_MAX_DURATION_MS) {
      return fail(candidate, "too_long");
    }
    const proxy = await media.makeProxy(source.url);
    if (proxy.kind === "skipped") return { kind: "stop", reason: "no_ffmpeg" };
    if (proxy.kind === "failed") return fail(candidate, proxy.error);
    try {
      return await analyze(candidate, proxy);
    } finally {
      await proxy.cleanup();
    }
  }

  for (const candidate of candidates) {
    const step = await process(candidate);
    if (step.kind === "stop") {
      outcome.stopped = step.reason;
      break;
    }
    if (step.kind === "failed") outcome.failed += 1;
    else if (step.kind === "skipped") outcome.skipped += 1;
    else if (step.reused) outcome.reused += 1;
    else outcome.analyzed += 1;
  }
  return { status: "ran", ...outcome };
}
