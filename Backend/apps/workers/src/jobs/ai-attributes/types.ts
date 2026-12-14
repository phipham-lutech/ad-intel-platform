import type { AttributeCatalog, CreativeAttribute } from "@adintel/shared";

export type ConfidenceBand = "applied" | "queued" | "discarded";

export interface AiAttributeCandidate {
  creativeId: string;
  spendUsd: string;
  isLabelCandidate: boolean;
  thumbnailUrl: string;
  // Attributes with no reliable effective value yet: the only ones the model is asked about.
  wanted: CreativeAttribute[];
}

export interface RetryPolicy {
  now: Date;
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
  rows: AiAttributeWrite[];
  applied: number;
  queued: number;
  discarded: number;
}

export interface AiAttributeStore {
  pickCandidates(query: CandidateQuery): Promise<AiAttributeCandidate[]>;
  // Active catalog values per enum Attribute; hook_seconds is numeric and has none.
  activeCatalog(): Promise<AttributeCatalog>;
  // Takes a lease on the Creative before any provider call, so overlapping ticks or worker replicas never pay twice
  // for one Creative. Returns the claim id, or null when the Creative is analyzed, leased by another run, or not yet
  // due for a retry.
  claim(request: ClaimRequest): Promise<string | null>;
  // false when the claim was lost (lease expired and taken over), in which case nothing is written.
  saveAnalysis(write: AnalysisWrite): Promise<boolean>;
  recordFailure(claimId: string, reason: AnalysisFailureReason, now: Date): Promise<void>;
  // Gives the Creative back untouched, as if it was never claimed (budget spent, unexpected error).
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
  stopped: AiAttributesStop;
}
