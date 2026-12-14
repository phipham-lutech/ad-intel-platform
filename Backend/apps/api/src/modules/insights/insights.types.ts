export type InsightStatus = "proposed" | "confirmed" | "retired";
export type InsightReviewStatus = "confirmed" | "retired";

export interface InsightScopeValue {
  readonly appId: string | null;
  readonly os: "android" | "ios" | null;
  readonly platform: string | null;
}

export interface InsightRecord {
  readonly id: string;
  readonly status: InsightStatus;
  readonly scope: InsightScopeValue;
  readonly statementCode: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly evidenceLiftIds: readonly string[];
  readonly aiTextVi: string | null;
  readonly reviewedBy: string | null;
  readonly reviewedAt: Date | null;
  readonly createdAt: Date;
  // created_at at full database precision (a Date keeps milliseconds only), so the list cursor never skips a row.
  readonly createdKey: string;
}

export interface InsightPosition {
  readonly createdKey: string;
  readonly id: string;
}

export interface InsightListFilter {
  readonly status?: InsightStatus;
  readonly appId?: string;
  // The page starts after this row in the order newest first.
  readonly after?: InsightPosition;
  readonly limit: number;
}

// Statuses an Insight may be reviewed from. A confirmed Insight can still be retired; a retired one is final.
export const REVIEWABLE_FROM: Readonly<Record<InsightReviewStatus, readonly InsightStatus[]>> = {
  confirmed: ["proposed"],
  retired: ["proposed", "confirmed"],
};
