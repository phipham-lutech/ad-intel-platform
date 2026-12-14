import type {
  DecisionStatus,
  EvaluationForRecommendation,
  NewRecommendation,
  StoredRecommendation,
} from "./recommendations.types";
import type { AppScope } from "../../iam/rbac/app-scope";

export const RECOMMENDATION_REPOSITORY = Symbol("RECOMMENDATION_REPOSITORY");

// Every read that starts from a client supplied id takes the caller's App Scope: an Evaluation or Recommendation of an
// App the caller may not see is reported as missing.
export interface RecommendationRepository {
  findEvaluation(id: string, scope: AppScope): Promise<EvaluationForRecommendation | null>;
  insert(recommendation: NewRecommendation): Promise<StoredRecommendation>;
  findById(id: string, scope: AppScope): Promise<StoredRecommendation | null>;
  // Moves a shown Recommendation to accepted or rejected. Null when it was not shown any more.
  decide(id: string, status: DecisionStatus, userId: string): Promise<StoredRecommendation | null>;
}
