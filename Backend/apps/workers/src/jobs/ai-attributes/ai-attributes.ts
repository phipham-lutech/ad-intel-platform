import { LlmBudgetExceededError, LlmUnavailableError, type LlmGateway } from "@adintel/llm-gateway";

import { applyConfidencePolicy } from "./policy";
import { ATTRIBUTES_OUTPUT_SCHEMA, buildAttributesInput } from "./prompt";

import type {
  AiAttributeCandidate,
  AiAttributeStore,
  AiAttributesConfig,
  AiAttributesOutcome,
  AiAttributesStop,
  AnalysisFailureReason,
  ThumbnailFetcher,
} from "./types";

export const DEFAULT_AI_ATTRIBUTES_CONFIG: AiAttributesConfig = {
  minSpendUsd: "200",
  batchSize: 10,
  maxFailedAttempts: 3,
  retryAfterMs: 6 * 60 * 60 * 1000,
  maxConsecutiveProviderFailures: 3,
};

export interface AiAttributesDeps {
  store: AiAttributeStore;
  gateway: LlmGateway;
  fetchThumbnail: ThumbnailFetcher;
  config?: Partial<AiAttributesConfig>;
  clock?: () => Date;
  warn?: (message: string) => void;
}

type Step = { kind: "done" } | { kind: "stop"; reason: AiAttributesStop };

// One tick of the ai-attributes queue (spec 8.2). It picks Creatives that deserve a label (Spend at or above the
// threshold or Label candidate) and lack a reliable Attribute, asks the model once per Creative Identity, and keeps
// the answer by confidence band. A spent daily budget ends the tick normally: nothing is marked, so the Creative is
// picked again after the budget resets.
export async function runAiAttributes(deps: AiAttributesDeps): Promise<AiAttributesOutcome> {
  const config: AiAttributesConfig = { ...DEFAULT_AI_ATTRIBUTES_CONFIG, ...deps.config };
  const clock = deps.clock ?? (() => new Date());
  const warn = deps.warn ?? (() => undefined);
  const outcome: AiAttributesOutcome = {
    considered: 0,
    analyzed: 0,
    failed: 0,
    applied: 0,
    queued: 0,
    discarded: 0,
    stopped: "completed",
  };
  const candidates = await deps.store.pickCandidates({
    minSpendUsd: config.minSpendUsd,
    limit: config.batchSize,
    now: clock(),
    maxFailedAttempts: config.maxFailedAttempts,
    retryAfterMs: config.retryAfterMs,
  });
  if (candidates.length === 0) return outcome;
  const catalog = await deps.store.activeCatalog();
  let consecutiveProviderFailures = 0;

  async function fail(creativeId: string, reason: AnalysisFailureReason): Promise<void> {
    outcome.failed += 1;
    await deps.store.recordFailure(creativeId, reason, clock());
  }

  async function analyze(candidate: AiAttributeCandidate): Promise<Step> {
    let image;
    try {
      image = await deps.fetchThumbnail(candidate.thumbnailUrl);
    } catch {
      warn(`ai-attributes creative=${candidate.creativeId} thumbnail unavailable`);
      await fail(candidate.creativeId, "THUMBNAIL_UNAVAILABLE");
      return { kind: "done" };
    }
    let generated;
    try {
      generated = await deps.gateway.generate({
        purpose: "CREATIVE_ATTRIBUTES",
        input: buildAttributesInput(candidate.wanted, catalog, image),
        schema: ATTRIBUTES_OUTPUT_SCHEMA,
      });
    } catch (error) {
      if (error instanceof LlmBudgetExceededError) return { kind: "stop", reason: "budget_exhausted" };
      if (!(error instanceof LlmUnavailableError)) throw error;
      warn(`ai-attributes creative=${candidate.creativeId} provider unavailable`);
      await fail(candidate.creativeId, "AI_UNAVAILABLE");
      consecutiveProviderFailures += 1;
      return consecutiveProviderFailures >= config.maxConsecutiveProviderFailures
        ? { kind: "stop", reason: "provider_unavailable" }
        : { kind: "done" };
    }
    consecutiveProviderFailures = 0;
    const policy = applyConfidencePolicy(generated.output.attributes, candidate.wanted, catalog);
    const saved = await deps.store.saveAnalysis({
      creativeId: candidate.creativeId,
      aiRunId: generated.usage.runId,
      promptVersion: generated.usage.promptVersion,
      rows: policy.rows,
      applied: policy.applied,
      queued: policy.queued,
      discarded: policy.discarded,
    });
    if (!saved) return { kind: "done" };
    outcome.analyzed += 1;
    outcome.applied += policy.applied;
    outcome.queued += policy.queued;
    outcome.discarded += policy.discarded;
    return { kind: "done" };
  }

  for (const candidate of candidates) {
    outcome.considered += 1;
    const step = await analyze(candidate);
    if (step.kind === "stop") {
      outcome.stopped = step.reason;
      break;
    }
  }
  return outcome;
}
