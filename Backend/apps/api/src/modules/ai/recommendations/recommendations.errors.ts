import { HttpException, HttpStatus } from "@nestjs/common";

export const RECOMMENDATION_CODES = {
  evaluationNotFound: "EVALUATION_NOT_FOUND",
  notFound: "RECOMMENDATION_NOT_FOUND",
  alreadyDecided: "RECOMMENDATION_ALREADY_DECIDED",
  notVerified: "RECOMMENDATION_NOT_VERIFIED",
  evidencePackUnavailable: "EVIDENCE_PACK_UNAVAILABLE",
  aiBudgetExceeded: "AI_BUDGET_EXCEEDED",
  aiUnavailable: "AI_UNAVAILABLE",
} as const;

export type RecommendationCode = (typeof RECOMMENDATION_CODES)[keyof typeof RECOMMENDATION_CODES];

export class RecommendationError extends HttpException {
  constructor(code: RecommendationCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const recommendationErrors = {
  evaluationNotFound: (): RecommendationError =>
    new RecommendationError(RECOMMENDATION_CODES.evaluationNotFound, HttpStatus.NOT_FOUND),
  notFound: (): RecommendationError => new RecommendationError(RECOMMENDATION_CODES.notFound, HttpStatus.NOT_FOUND),
  alreadyDecided: (): RecommendationError =>
    new RecommendationError(RECOMMENDATION_CODES.alreadyDecided, HttpStatus.CONFLICT),
  notVerified: (): RecommendationError =>
    new RecommendationError(RECOMMENDATION_CODES.notVerified, HttpStatus.CONFLICT),
  evidencePackUnavailable: (): RecommendationError =>
    new RecommendationError(RECOMMENDATION_CODES.evidencePackUnavailable, HttpStatus.SERVICE_UNAVAILABLE),
  budgetExceeded: (purpose: string): RecommendationError =>
    new RecommendationError(RECOMMENDATION_CODES.aiBudgetExceeded, HttpStatus.TOO_MANY_REQUESTS, { purpose }),
  aiUnavailable: (): RecommendationError =>
    new RecommendationError(RECOMMENDATION_CODES.aiUnavailable, HttpStatus.SERVICE_UNAVAILABLE),
};
