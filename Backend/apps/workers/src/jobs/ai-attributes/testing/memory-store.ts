import type {
  AiAttributeCandidate,
  AiAttributeStore,
  AnalysisFailureReason,
  AnalysisWrite,
  CandidateQuery,
} from "../types";
import type { AttributeCatalog } from "@adintel/shared";

interface StoredAnalysis {
  status: "analyzed" | "failed";
  attempts: number;
  updatedAt: Date;
  write?: AnalysisWrite;
  reason?: AnalysisFailureReason;
}

// In-memory AiAttributeStore for unit tests. `candidates` plays the Spend, Label and thumbnail rule of the SQL store.
export class MemoryAiAttributeStore implements AiAttributeStore {
  candidates: AiAttributeCandidate[] = [];
  catalog: AttributeCatalog = {};
  readonly analyses = new Map<string, StoredAnalysis>();

  pickCandidates(query: CandidateQuery): Promise<AiAttributeCandidate[]> {
    const eligible = this.candidates.filter((candidate) => {
      const existing = this.analyses.get(candidate.creativeId);
      if (existing === undefined) return true;
      return (
        existing.status === "failed" &&
        existing.attempts < query.maxFailedAttempts &&
        query.now.getTime() - existing.updatedAt.getTime() >= query.retryAfterMs
      );
    });
    return Promise.resolve(eligible.slice(0, query.limit));
  }

  activeCatalog(): Promise<AttributeCatalog> {
    return Promise.resolve(this.catalog);
  }

  saveAnalysis(write: AnalysisWrite): Promise<boolean> {
    const existing = this.analyses.get(write.creativeId);
    if (existing?.status === "analyzed") return Promise.resolve(false);
    this.analyses.set(write.creativeId, {
      status: "analyzed",
      attempts: (existing?.attempts ?? 0) + 1,
      updatedAt: new Date(),
      write,
    });
    return Promise.resolve(true);
  }

  recordFailure(creativeId: string, reason: AnalysisFailureReason, now: Date): Promise<void> {
    const existing = this.analyses.get(creativeId);
    if (existing?.status === "analyzed") return Promise.resolve();
    this.analyses.set(creativeId, {
      status: "failed",
      attempts: (existing?.attempts ?? 0) + 1,
      updatedAt: now,
      reason,
    });
    return Promise.resolve();
  }
}
