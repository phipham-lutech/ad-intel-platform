import type { InsightListFilter, InsightRecord, InsightReviewStatus } from "./insights.types";
import type { AppScope } from "../iam/rbac/app-scope";

export const INSIGHT_REPOSITORY = Symbol("INSIGHT_REPOSITORY");

// Every read takes the caller's App Scope: an Insight of an App the caller may not see is reported as missing.
export interface InsightRepository {
  // Newest first. Returns at most filter.limit + 1 rows so the caller can tell whether another page exists.
  list(scope: AppScope, filter: InsightListFilter): Promise<InsightRecord[]>;
  findById(id: string, scope: AppScope): Promise<InsightRecord | null>;
  // Moves the Insight to the status and records who reviewed it and when, in one statement. Null when it is missing,
  // out of scope, or no longer in a status the move is allowed from.
  review(id: string, status: InsightReviewStatus, userId: string, scope: AppScope): Promise<InsightRecord | null>;
}
