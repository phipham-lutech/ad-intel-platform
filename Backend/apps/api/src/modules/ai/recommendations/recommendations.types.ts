import type { commonV1, llmRecommendationOutputV1 } from "@adintel/contracts";

export type Verdict = llmRecommendationOutputV1.LlmRecommendationOutputVerdict;
export type Statement = llmRecommendationOutputV1.Statement;
export type Action = llmRecommendationOutputV1.Action;

export type RecommendationStatus = "shown" | "accepted" | "rejected";
export type DecisionStatus = "accepted" | "rejected";
export type VerifierOutcome = "passed" | "rejected";

// The columns of an Evaluation that a Recommendation needs. The Label is only read here to verify the answer.
export interface EvaluationForRecommendation {
  readonly id: string;
  readonly level: commonV1.Level;
  readonly appId: string;
  readonly label: commonV1.Label;
}

export interface NewRecommendation {
  readonly evaluationId: string;
  readonly aiRunId: string;
  readonly verdict: Verdict;
  readonly claims: readonly Statement[];
  readonly counterEvidence: readonly Statement[];
  readonly actions: readonly Action[];
}

export interface StoredRecommendation extends NewRecommendation {
  readonly id: string;
  readonly status: RecommendationStatus;
  readonly decidedBy: string | null;
  readonly createdAt: Date;
  // ai_runs.verifier_result of the run behind this row; recommendations has no column of its own for it.
  readonly verifierResult: VerifierOutcome;
  readonly level: commonV1.Level;
  readonly appId: string;
}
