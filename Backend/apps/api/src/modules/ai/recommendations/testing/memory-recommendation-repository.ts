import { randomUUID } from "node:crypto";

import type { AppScope } from "../../../iam/rbac/app-scope";
import type { RecommendationRepository } from "../recommendations.repository";
import type {
  DecisionStatus,
  EvaluationForRecommendation,
  NewRecommendation,
  StoredRecommendation,
  VerifierOutcome,
} from "../recommendations.types";

export class MemoryRecommendationRepository implements RecommendationRepository {
  readonly evaluations = new Map<string, EvaluationForRecommendation>();
  readonly recommendations = new Map<string, StoredRecommendation>();

  constructor(private readonly verifierResultOf: (aiRunId: string) => VerifierOutcome) {}

  addEvaluation(evaluation: EvaluationForRecommendation): void {
    this.evaluations.set(evaluation.id, evaluation);
  }

  findEvaluation(id: string, scope: AppScope): Promise<EvaluationForRecommendation | null> {
    const found = this.evaluations.get(id);
    return Promise.resolve(found !== undefined && scope.allows(found.appId) ? found : null);
  }

  insert(recommendation: NewRecommendation): Promise<StoredRecommendation> {
    const evaluation = this.evaluations.get(recommendation.evaluationId);
    if (evaluation === undefined) return Promise.reject(new Error("foreign key: evaluation does not exist"));
    const stored: StoredRecommendation = {
      ...recommendation,
      id: randomUUID(),
      status: "shown",
      decidedBy: null,
      createdAt: new Date(),
      verifierResult: this.verifierResultOf(recommendation.aiRunId),
      level: evaluation.level,
      appId: evaluation.appId,
    };
    this.recommendations.set(stored.id, stored);
    return Promise.resolve(stored);
  }

  findById(id: string, scope: AppScope): Promise<StoredRecommendation | null> {
    const found = this.recommendations.get(id);
    return Promise.resolve(found !== undefined && scope.allows(found.appId) ? found : null);
  }

  decide(id: string, status: DecisionStatus, userId: string): Promise<StoredRecommendation | null> {
    const found = this.recommendations.get(id);
    if (found?.status !== "shown") return Promise.resolve(null);
    const decided = { ...found, status, decidedBy: userId };
    this.recommendations.set(id, decided);
    return Promise.resolve(decided);
  }
}
