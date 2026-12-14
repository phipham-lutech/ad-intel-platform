import { HttpException, HttpStatus } from "@nestjs/common";

export const INSIGHT_CODES = {
  notFound: "INSIGHT_NOT_FOUND",
  notReviewable: "INSIGHT_NOT_REVIEWABLE",
} as const;

export type InsightCode = (typeof INSIGHT_CODES)[keyof typeof INSIGHT_CODES];

export class InsightError extends HttpException {
  constructor(code: InsightCode, status: HttpStatus, params?: Record<string, unknown>) {
    super(params === undefined ? { code } : { code, params }, status);
  }
}

export const insightErrors = {
  notFound: (): InsightError => new InsightError(INSIGHT_CODES.notFound, HttpStatus.NOT_FOUND),
  notReviewable: (status: string, target: string): InsightError =>
    new InsightError(INSIGHT_CODES.notReviewable, HttpStatus.CONFLICT, { status, target }),
};
