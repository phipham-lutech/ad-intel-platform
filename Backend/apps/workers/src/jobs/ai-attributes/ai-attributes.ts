import { LlmBudgetExceededError, LlmUnavailableError, type LlmGateway } from "@adintel/llm-gateway";
import { aspectRatioFromName, videoFactsSchema } from "@adintel/shared";

import { applyConfidencePolicy } from "./policy";
import {
  ATTRIBUTES_OUTPUT_SCHEMA,
  PROMPT_VERSIONS,
  THUMBNAIL_PROMPT_VERSION,
  VIDEO_FACTS_PROMPT_VERSION,
  askableAttributes,
  buildAttributesInput,
  buildVideoFactsInput,
  type AttributesAnswer,
} from "./prompt";
import { ThumbnailError } from "./thumbnail";
import { MEASURED_ATTRIBUTES, measuredRows, renderVideoFacts } from "./video-facts";

import type {
  AiAttributeCandidate,
  AnalysisWrite,
  AiAttributeStore,
  AiAttributesConfig,
  AiAttributesOutcome,
  AiAttributesStop,
  AnalysisFailureReason,
  NameRatioWrite,
  RetryPolicy,
  ThumbnailFetcher,
  VideoFactsRef,
} from "./types";
import type { LlmGenerateResult, LlmInput, ProviderFailureReason } from "@adintel/llm-gateway";
import type { AttributeCatalog } from "@adintel/shared";

export const DEFAULT_AI_ATTRIBUTES_CONFIG: AiAttributesConfig = {
  minSpendUsd: "200",
  batchSize: 10,
  maxFailedAttempts: 3,
  retryAfterMs: 6 * 60 * 60 * 1000,
  providerRetryAfterMs: 30 * 60 * 1000,
  // Longer than the worst case for one Creative: 15s thumbnail plus a 60s primary and a 60s fallback model call.
  leaseMs: 15 * 60 * 1000,
  maxConsecutiveProviderFailures: 3,
};

// Failures that come from what the model said about this Creative, not from the provider being down.
const OUTPUT_FAILURES: ReadonlySet<ProviderFailureReason> = new Set([
  "OUTPUT_NOT_JSON",
  "OUTPUT_SCHEMA_MISMATCH",
  "OUTPUT_TRUNCATED",
]);

export interface AiAttributesDeps {
  store: AiAttributeStore;
  gateway: LlmGateway;
  fetchThumbnail: ThumbnailFetcher;
  config?: Partial<AiAttributesConfig>;
  clock?: () => Date;
  warn?: (message: string) => void;
}

type Step = { kind: "done" } | { kind: "stop"; reason: AiAttributesStop };

function failureReasonOf(error: LlmUnavailableError): AnalysisFailureReason {
  const outputOnly =
    error.failures.length > 0 && error.failures.every((failure) => OUTPUT_FAILURES.has(failure.reason));
  return outputOnly ? "AI_OUTPUT_INVALID" : "AI_UNAVAILABLE";
}

function narrowToCatalog(candidate: AiAttributeCandidate, catalog: AttributeCatalog): AiAttributeCandidate {
  return { ...candidate, wanted: askableAttributes(candidate.wanted, catalog) };
}

const MAX_SUMMARY_LENGTH = 600;

function summaryOf(text: string | null): string | null {
  const trimmed = text?.trim() ?? "";
  return trimmed === "" ? null : trimmed.slice(0, MAX_SUMMARY_LENGTH);
}

// Ratio tokens in Ad names ("..._9x16 (3)") give aspect_ratio for free and before the Spend threshold, so every
// Creative gets it, not only the ones the model is asked about.
async function labelRatiosFromNames(store: AiAttributeStore, catalog: AttributeCatalog): Promise<number> {
  const named = await store.ratioNameCandidates();
  const writes = named.flatMap((creative): NameRatioWrite[] => {
    const value = aspectRatioFromName(creative.displayName, catalog);
    return value === null ? [] : [{ creativeId: creative.creativeId, value }];
  });
  return writes.length === 0 ? 0 : store.saveNameRatios(writes);
}

// One tick of the ai-attributes queue (spec 8.2). It first reads aspect_ratio from ratio tokens in Creative names, then
// picks Creatives that deserve a label (Spend at or above the threshold or Label candidate) and lack a reliable
// Attribute, claims each one before asking the model, asks once per Creative Identity and prompt version, and keeps
// the answer by confidence band. A Creative with ready video facts is labelled from the facts (pace and hook moment
// measured, the rest by the model with evidence quoted from the facts); one without is labelled from its thumbnail at
// a capped confidence. A spent daily budget ends the tick normally: the claim is released untouched, so the Creative
// is picked again after the budget resets.
export async function runAiAttributes(deps: AiAttributesDeps): Promise<AiAttributesOutcome> {
  const config: AiAttributesConfig = { ...DEFAULT_AI_ATTRIBUTES_CONFIG, ...deps.config };
  const clock = deps.clock ?? (() => new Date());
  const warn = deps.warn ?? (() => undefined);
  const outcome: AiAttributesOutcome = {
    considered: 0,
    skipped: 0,
    analyzed: 0,
    failed: 0,
    applied: 0,
    queued: 0,
    discarded: 0,
    named: 0,
    stopped: "completed",
  };
  const retry = (): RetryPolicy => ({
    now: clock(),
    maxFailedAttempts: config.maxFailedAttempts,
    retryAfterMs: config.retryAfterMs,
    providerRetryAfterMs: config.providerRetryAfterMs,
  });
  const catalog = await deps.store.activeCatalog();
  outcome.named = await labelRatiosFromNames(deps.store, catalog);
  const candidates = await deps.store.pickCandidates({
    ...retry(),
    minSpendUsd: config.minSpendUsd,
    limit: config.batchSize,
    promptVersions: PROMPT_VERSIONS,
  });
  if (candidates.length === 0) return outcome;
  let consecutiveProviderFailures = 0;

  async function fail(claimId: string, reason: AnalysisFailureReason, thumbnailUrl?: string | null): Promise<void> {
    outcome.failed += 1;
    await deps.store.recordFailure(claimId, reason, clock(), thumbnailUrl);
  }

  type Generated = { kind: "answer"; result: LlmGenerateResult<AttributesAnswer> } | Step;

  async function ask(candidate: AiAttributeCandidate, claimId: string, input: LlmInput): Promise<Generated> {
    try {
      const result = await deps.gateway.generate({
        purpose: "CREATIVE_ATTRIBUTES",
        input,
        schema: ATTRIBUTES_OUTPUT_SCHEMA,
      });
      consecutiveProviderFailures = 0;
      return { kind: "answer", result };
    } catch (error) {
      if (error instanceof LlmBudgetExceededError) {
        await deps.store.release(claimId);
        return { kind: "stop", reason: "budget_exhausted" };
      }
      if (!(error instanceof LlmUnavailableError)) throw error;
      const reason = failureReasonOf(error);
      const what = reason === "AI_UNAVAILABLE" ? "provider unavailable" : "model output invalid";
      warn(`ai-attributes creative=${candidate.creativeId} ${what}`);
      await fail(claimId, reason);
      if (reason !== "AI_UNAVAILABLE") return { kind: "done" };
      consecutiveProviderFailures += 1;
      return consecutiveProviderFailures >= config.maxConsecutiveProviderFailures
        ? { kind: "stop", reason: "provider_unavailable" }
        : { kind: "done" };
    }
  }

  async function save(write: AnalysisWrite): Promise<Step> {
    const saved = await deps.store.saveAnalysis(write);
    if (!saved) {
      warn(`ai-attributes creative=${write.creativeId} claim lost before the answer was saved`);
      return { kind: "done" };
    }
    outcome.analyzed += 1;
    outcome.applied += write.applied;
    outcome.queued += write.queued;
    outcome.discarded += write.discarded;
    return { kind: "done" };
  }

  async function fromThumbnail(candidate: AiAttributeCandidate, claimId: string): Promise<Step> {
    let image;
    try {
      if (candidate.thumbnailUrl === null) throw new Error("no thumbnail");
      image = await deps.fetchThumbnail(candidate.thumbnailUrl);
    } catch (error) {
      const why = error instanceof ThumbnailError ? error.reason : "UNKNOWN";
      warn(`ai-attributes creative=${candidate.creativeId} thumbnail unavailable: ${why}`);
      await fail(claimId, "THUMBNAIL_UNAVAILABLE", candidate.thumbnailUrl);
      return { kind: "done" };
    }
    const generated = await ask(candidate, claimId, buildAttributesInput(candidate, catalog, image));
    if (generated.kind !== "answer") return generated;
    const { output, usage } = generated.result;
    const policy = applyConfidencePolicy(output.attributes, candidate.wanted, catalog, { basis: "thumbnail" });
    return save({
      creativeId: candidate.creativeId,
      claimId,
      aiRunId: usage.runId,
      promptVersion: THUMBNAIL_PROMPT_VERSION,
      basis: "thumbnail",
      asked: candidate.wanted,
      summary: summaryOf(output.summary_vi),
      ...policy,
    });
  }

  async function fromVideoFacts(candidate: AiAttributeCandidate, ref: VideoFactsRef, claimId: string): Promise<Step> {
    const parsed = videoFactsSchema.safeParse(ref.facts);
    if (!parsed.success) {
      warn(
        `ai-attributes creative=${candidate.creativeId} video facts of ${ref.externalRef} do not match the contract`,
      );
      await fail(claimId, "VIDEO_FACTS_INVALID");
      return { kind: "done" };
    }
    const facts = parsed.data;
    const measured = measuredRows(facts, candidate.wanted, catalog);
    const asked = candidate.wanted.filter((attribute) => !MEASURED_ATTRIBUTES.has(attribute));
    const base = {
      creativeId: candidate.creativeId,
      claimId,
      promptVersion: VIDEO_FACTS_PROMPT_VERSION,
      basis: "video_facts" as const,
      asked: candidate.wanted,
    };
    if (asked.length === 0) {
      return save({
        ...base,
        aiRunId: null,
        summary: null,
        rows: measured,
        applied: measured.length,
        queued: 0,
        discarded: 0,
      });
    }
    const rendered = renderVideoFacts(facts);
    const generated = await ask(candidate, claimId, buildVideoFactsInput(candidate, asked, catalog, rendered));
    if (generated.kind !== "answer") return generated;
    const { output, usage } = generated.result;
    const policy = applyConfidencePolicy(output.attributes, asked, catalog, {
      basis: "video_facts",
      renderedFacts: rendered,
      durationMs: facts.input.duration_ms,
    });
    return save({
      ...base,
      aiRunId: usage.runId,
      summary: summaryOf(output.summary_vi),
      rows: [...measured, ...policy.rows],
      applied: policy.applied + measured.length,
      queued: policy.queued,
      discarded: policy.discarded,
    });
  }

  for (const picked of candidates) {
    outcome.considered += 1;
    const candidate = narrowToCatalog(picked, catalog);
    if (candidate.wanted.length === 0) {
      warn(`ai-attributes creative=${candidate.creativeId} no askable attribute: catalog has no active values`);
      outcome.skipped += 1;
      continue;
    }
    const facts = candidate.videoFacts;
    const claimId = await deps.store.claim({
      ...retry(),
      creativeId: candidate.creativeId,
      leaseMs: config.leaseMs,
      promptVersion: facts === null ? THUMBNAIL_PROMPT_VERSION : VIDEO_FACTS_PROMPT_VERSION,
      withVideoFacts: facts !== null,
      thumbnailUrl: candidate.thumbnailUrl,
    });
    if (claimId === null) {
      outcome.skipped += 1;
      continue;
    }
    let step: Step;
    try {
      step = facts === null ? await fromThumbnail(candidate, claimId) : await fromVideoFacts(candidate, facts, claimId);
    } catch (error) {
      await deps.store.release(claimId).catch(() => undefined);
      throw error;
    }
    if (step.kind === "stop") {
      outcome.stopped = step.reason;
      break;
    }
  }
  return outcome;
}
