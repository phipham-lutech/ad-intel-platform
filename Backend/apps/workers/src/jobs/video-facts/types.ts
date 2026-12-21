import type { VideoFacts } from "@adintel/shared";

export const VIDEO_FACTS_FAILURES = [
  "source_unavailable",
  "not_permitted",
  "too_long",
  "unsupported_codec",
  "model_error",
  "timeout",
] as const;
export type VideoFactsFailure = (typeof VIDEO_FACTS_FAILURES)[number];

export interface VideoCandidate {
  readonly videoId: string;
  readonly adAccountExternalId: string;
  readonly credentialId: string;
  readonly spendUsd: string;
}

export interface CandidateQuery {
  readonly minSpendUsd: string;
  readonly spendSince: string;
  readonly now: Date;
  readonly limit: number;
}

export interface ReadyWrite {
  readonly facts: VideoFacts;
  readonly sha256: string;
  readonly at: Date;
}

export interface VideoFactsStore {
  candidates(query: CandidateQuery): Promise<VideoCandidate[]>;
  findReadyBySha(sha256: string, factsVersion: number): Promise<VideoFacts | null>;
  saveReady(candidate: VideoCandidate, write: ReadyWrite): Promise<void>;
  saveFailed(candidate: VideoCandidate, error: VideoFactsFailure, at: Date): Promise<void>;
}

export type VideoFactsStop = "budget_exhausted" | "provider_unavailable" | "no_ffmpeg" | "meta_unavailable";

export type VideoFactsOutcome =
  | { readonly status: "idle"; readonly reason: "no_llm_provider" }
  | {
      readonly status: "ran";
      readonly analyzed: number;
      readonly reused: number;
      readonly failed: number;
      readonly skipped: number;
      readonly swept: number;
      readonly stopped: VideoFactsStop | null;
    };
