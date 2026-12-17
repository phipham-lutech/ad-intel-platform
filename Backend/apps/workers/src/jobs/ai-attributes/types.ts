import type { AttributeCatalog, CreativeAttribute } from "@adintel/shared";

export type ConfidenceBand = "applied" | "queued" | "discarded";

export type MediaKind = "video" | "image" | "playable";

export interface AiAttributeCandidate {
  creativeId: string;
  // The Ad name the Creative was named after; tokens such as 9x16, Film, VID or en help the model.
  displayName: string;
  mediaKind: MediaKind | null;
  spendUsd: string;
  isLabelCandidate: boolean;
  thumbnailUrl: string;
  // Attributes with no reliable effective value yet: the only ones the model is asked about.
  wanted: CreativeAttribute[];
}

export interface RetryPolicy {
  now: Date;
  // An analysis by another prompt version makes the Creative claimable again, once per version.
  promptVersion: string;
  // Creative-specific failures (THUMBNAIL_UNAVAILABLE, AI_OUTPUT_INVALID) count toward this cap; AI_UNAVAILABLE never
  // does, because a provider-wide outage says nothing about the Creative.
  maxFailedAttempts: number;
  retryAfterMs: number;
  providerRetryAfterMs: number;
}

export interface CandidateQuery extends RetryPolicy {
  minSpendUsd: string;
  limit: number;
}

export interface ClaimRequest extends RetryPolicy {
  creativeId: string;
  leaseMs: number;
}

export interface AiAttributeWrite {
  attribute: CreativeAttribute;
  value: string;
  confidence: string;
}

export interface AnalysisWrite {
  creativeId: string;
  claimId: string;
  aiRunId: string;
  promptVersion: string;
  summary: string | null;
  rows: AiAttributeWrite[];
  applied: number;
  queued: number;
  discarded: number;
}

export interface NamedCreative {
  creativeId: string;
  displayName: string;
}

export interface NameRatioWrite {
  creativeId: string;
  value: string;
}

export interface AiAttributeStore {
  // Creatives with no aspect_ratio from manual, enrichment or naming whose name holds a width x height token.
  ratioNameCandidates(): Promise<NamedCreative[]>;
  // Writes each value as a naming row without a convention version, confidence 0.95; returns how many landed.
  saveNameRatios(writes: readonly NameRatioWrite[]): Promise<number>;
  pickCandidates(query: CandidateQuery): Promise<AiAttributeCandidate[]>;
  // Active catalog values per enum Attribute; hook_seconds is numeric and has none.
  activeCatalog(): Promise<AttributeCatalog>;
  // Takes a lease on the Creative before any provider call, so overlapping ticks or worker replicas never pay twice
  // for one Creative. Returns the claim id, or null when the Creative is analyzed by this prompt version, leased by
  // another run, or not yet due for a retry.
  claim(request: ClaimRequest): Promise<string | null>;
  // false when the claim was lost (lease expired and taken over), in which case nothing is written.
  saveAnalysis(write: AnalysisWrite): Promise<boolean>;
  recordFailure(claimId: string, reason: AnalysisFailureReason, now: Date): Promise<void>;
  // Gives the Creative back untouched, as if it was never claimed (budget spent, unexpected error): an earlier
  // analysis or failure is restored as it was.
  release(claimId: string): Promise<void>;
}

export type AnalysisFailureReason = "THUMBNAIL_UNAVAILABLE" | "AI_OUTPUT_INVALID" | "AI_UNAVAILABLE";

export const PROVIDER_WIDE_FAILURE: AnalysisFailureReason = "AI_UNAVAILABLE";

export interface ThumbnailImage {
  mimeType: string;
  dataBase64: string;
}

export type ThumbnailFetcher = (url: string) => Promise<ThumbnailImage>;

export interface AiAttributesConfig {
  minSpendUsd: string;
  batchSize: number;
  maxFailedAttempts: number;
  retryAfterMs: number;
  providerRetryAfterMs: number;
  leaseMs: number;
  maxConsecutiveProviderFailures: number;
}

export type AiAttributesStop = "completed" | "budget_exhausted" | "provider_unavailable";

export interface AiAttributesOutcome {
  considered: number;
  // Picked but leased by another run or no longer due, so not sent to the model by this tick.
  skipped: number;
  analyzed: number;
  failed: number;
  applied: number;
  queued: number;
  discarded: number;
  // aspect_ratio values read from a ratio token in the Creative name, without the model.
  named: number;
  stopped: AiAttributesStop;
}
