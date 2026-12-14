import { randomUUID } from "node:crypto";

import { PROVIDER_WIDE_FAILURE } from "../types";

import type {
  AiAttributeCandidate,
  AiAttributeStore,
  AnalysisFailureReason,
  AnalysisWrite,
  CandidateQuery,
  ClaimRequest,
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
}

// In-memory AiAttributeStore for unit tests. `candidates` plays the Spend, Label and thumbnail rule of the SQL store;
// the retry and lease rule mirrors the SQL one.
export class MemoryAiAttributeStore implements AiAttributeStore {
  candidates: AiAttributeCandidate[] = [];
  catalog: AttributeCatalog = {};
  readonly analyses = new Map<string, StoredAnalysis>();

  private eligible(creativeId: string, policy: RetryPolicy): boolean {
    const existing = this.analyses.get(creativeId);
    if (existing === undefined) return true;
    const now = policy.now.getTime();
    if (existing.status === "in_progress") return (existing.leaseUntil?.getTime() ?? 0) <= now;
    if (existing.status !== "failed") return false;
    const waited = now - existing.updatedAt.getTime();
    if (existing.reason === PROVIDER_WIDE_FAILURE) return waited >= policy.providerRetryAfterMs;
    return existing.attempts < policy.maxFailedAttempts && waited >= policy.retryAfterMs;
  }

  private byClaim(claimId: string): [string, StoredAnalysis] | undefined {
    return [...this.analyses.entries()].find(([, analysis]) => analysis.claimId === claimId);
  }

  pickCandidates(query: CandidateQuery): Promise<AiAttributeCandidate[]> {
    const eligible = this.candidates.filter((candidate) => this.eligible(candidate.creativeId, query));
    return Promise.resolve(eligible.slice(0, query.limit));
  }

  activeCatalog(): Promise<AttributeCatalog> {
    return Promise.resolve(this.catalog);
  }

  claim(request: ClaimRequest): Promise<string | null> {
    if (!this.eligible(request.creativeId, request)) return Promise.resolve(null);
    const claimId = randomUUID();
    const existing = this.analyses.get(request.creativeId);
    this.analyses.set(request.creativeId, {
      ...(existing ?? { attempts: 0, updatedAt: request.now }),
      status: "in_progress",
      claimId,
      leaseUntil: new Date(request.now.getTime() + request.leaseMs),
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

  recordFailure(claimId: string, reason: AnalysisFailureReason, now: Date): Promise<void> {
    const found = this.byClaim(claimId);
    if (found === undefined) return Promise.resolve();
    const [creativeId, existing] = found;
    this.analyses.set(creativeId, {
      status: "failed",
      attempts: existing.attempts + (reason === PROVIDER_WIDE_FAILURE ? 0 : 1),
      updatedAt: now,
      reason,
    });
    return Promise.resolve();
  }

  release(claimId: string): Promise<void> {
    const found = this.byClaim(claimId);
    if (found === undefined) return Promise.resolve();
    const [creativeId, existing] = found;
    if (existing.reason === undefined) {
      this.analyses.delete(creativeId);
      return Promise.resolve();
    }
    this.analyses.set(creativeId, {
      status: "failed",
      attempts: existing.attempts,
      updatedAt: existing.updatedAt,
      reason: existing.reason,
    });
    return Promise.resolve();
  }
}
