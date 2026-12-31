import { randomUUID } from "node:crypto";

import { PROVIDER_WIDE_FAILURE } from "../types";

import type {
  AiAttributeCandidate,
  AiAttributeStore,
  AnalysisFailureReason,
  AnalysisWrite,
  CandidateQuery,
  ClaimRequest,
  NameRatioWrite,
  NamedCreative,
  RetryPolicy,
} from "../types";
import type { AttributeCatalog } from "@adintel/shared";

export interface StoredAnalysis {
  status: "analyzed" | "failed" | "in_progress";
  attempts: number;
  updatedAt: Date;
  claimId?: string;
  leaseUntil?: Date;
  write?: AnalysisWrite;
  reason?: AnalysisFailureReason;
  failedThumbnailUrl?: string | null;
  // What was there before the current claim, given back by release.
  previous?: StoredAnalysis;
}

// In-memory AiAttributeStore for unit tests. `candidates` plays the Spend, Label and thumbnail rule of the SQL store
// and `ratioNames` the name token prefilter; the retry, lease and prompt version rule mirrors the SQL one.
export class MemoryAiAttributeStore implements AiAttributeStore {
  candidates: AiAttributeCandidate[] = [];
  ratioNames: NamedCreative[] = [];
  catalog: AttributeCatalog = {};
  readonly analyses = new Map<string, StoredAnalysis>();
  readonly nameRatios = new Map<string, string>();

  private eligible(
    creativeId: string,
    policy: RetryPolicy,
    version: string,
    withFacts: boolean,
    thumbnailUrl: string | null,
  ): boolean {
    const existing = this.analyses.get(creativeId);
    if (existing === undefined) return true;
    const now = policy.now.getTime();
    if (existing.status === "in_progress") return (existing.leaseUntil?.getTime() ?? 0) <= now;
    if (existing.status === "analyzed") return existing.write?.promptVersion !== version;
    if (existing.reason === "THUMBNAIL_UNAVAILABLE" && withFacts) return true;
    const waited = now - existing.updatedAt.getTime();
    if (existing.reason === PROVIDER_WIDE_FAILURE) return waited >= policy.providerRetryAfterMs;
    if (waited < policy.retryAfterMs) return false;
    const replaced =
      existing.reason === "THUMBNAIL_UNAVAILABLE" &&
      thumbnailUrl !== null &&
      (existing.failedThumbnailUrl ?? null) !== thumbnailUrl;
    return existing.attempts < policy.maxFailedAttempts || replaced;
  }

  private byClaim(claimId: string): [string, StoredAnalysis] | undefined {
    return [...this.analyses.entries()].find(([, analysis]) => analysis.claimId === claimId);
  }

  ratioNameCandidates(): Promise<NamedCreative[]> {
    return Promise.resolve(this.ratioNames.filter((creative) => !this.nameRatios.has(creative.creativeId)));
  }

  saveNameRatios(writes: readonly NameRatioWrite[]): Promise<number> {
    for (const write of writes) this.nameRatios.set(write.creativeId, write.value);
    return Promise.resolve(writes.length);
  }

  pickCandidates(query: CandidateQuery): Promise<AiAttributeCandidate[]> {
    const eligible = this.candidates
      .filter((candidate) =>
        this.eligible(
          candidate.creativeId,
          query,
          candidate.videoFacts === null ? query.promptVersions.thumbnail : query.promptVersions.videoFacts,
          candidate.videoFacts !== null,
          candidate.thumbnailUrl,
        ),
      )
      .map((candidate) =>
        this.nameRatios.has(candidate.creativeId)
          ? { ...candidate, wanted: candidate.wanted.filter((attribute) => attribute !== "aspect_ratio") }
          : candidate,
      );
    return Promise.resolve(eligible.slice(0, query.limit));
  }

  activeCatalog(): Promise<AttributeCatalog> {
    return Promise.resolve(this.catalog);
  }

  claim(request: ClaimRequest): Promise<string | null> {
    const { creativeId, promptVersion, withVideoFacts, thumbnailUrl } = request;
    if (!this.eligible(creativeId, request, promptVersion, withVideoFacts, thumbnailUrl)) return Promise.resolve(null);
    const claimId = randomUUID();
    const existing = this.analyses.get(creativeId);
    this.analyses.set(creativeId, {
      ...(existing ?? { attempts: 0, updatedAt: request.now }),
      status: "in_progress",
      claimId,
      leaseUntil: new Date(request.now.getTime() + request.leaseMs),
      ...(existing === undefined || existing.status === "in_progress" ? {} : { previous: existing }),
    });
    return Promise.resolve(claimId);
  }

  saveAnalysis(write: AnalysisWrite): Promise<boolean> {
    const existing = this.analyses.get(write.creativeId);
    if (existing?.status !== "in_progress" || existing.claimId !== write.claimId) return Promise.resolve(false);
    this.analyses.set(write.creativeId, {
      status: "analyzed",
      attempts: existing.attempts,
      updatedAt: new Date(),
      write,
    });
    return Promise.resolve(true);
  }

  recordFailure(
    claimId: string,
    reason: AnalysisFailureReason,
    now: Date,
    failedThumbnailUrl: string | null = null,
  ): Promise<void> {
    const found = this.byClaim(claimId);
    if (found === undefined) return Promise.resolve();
    const [creativeId, existing] = found;
    this.analyses.set(creativeId, {
      status: "failed",
      attempts: existing.attempts + (reason === PROVIDER_WIDE_FAILURE ? 0 : 1),
      updatedAt: now,
      reason,
      failedThumbnailUrl,
    });
    return Promise.resolve();
  }

  release(claimId: string): Promise<void> {
    const found = this.byClaim(claimId);
    if (found === undefined) return Promise.resolve();
    const [creativeId, existing] = found;
    if (existing.previous === undefined) this.analyses.delete(creativeId);
    else this.analyses.set(creativeId, existing.previous);
    return Promise.resolve();
  }
}
