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

export interface CandidateQuery {
  minSpendUsd: string;
  limit: number;
  now: Date;
  maxFailedAttempts: number;
  retryAfterMs: number;
}

export interface AiAttributeWrite {
  attribute: CreativeAttribute;
  value: string;
  confidence: string;
}

export interface AnalysisWrite {
  creativeId: string;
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
  // false when the Creative was already analyzed, in which case nothing is written.
  saveAnalysis(write: AnalysisWrite): Promise<boolean>;
  recordFailure(creativeId: string, reason: AnalysisFailureReason, now: Date): Promise<void>;
}

export type AnalysisFailureReason = "THUMBNAIL_UNAVAILABLE" | "AI_UNAVAILABLE";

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
  maxConsecutiveProviderFailures: number;
}

export type AiAttributesStop = "completed" | "budget_exhausted" | "provider_unavailable";

export interface AiAttributesOutcome {
  considered: number;
  analyzed: number;
  failed: number;
  applied: number;
  queued: number;
  discarded: number;
  stopped: AiAttributesStop;
}
