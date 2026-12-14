export type LiftBasis = "mmp" | "platform_only";
export type LiftDirection = "outperforms" | "underperforms";

// The columns of lift_results that identify what a Lift is about, without the day it was computed.
export interface LiftKey {
  basis: LiftBasis;
  appId: string;
  os: "android" | "ios";
  platformCode: string;
  cohortAge: string;
  attribute: string;
  value: string;
}

// One row of lift_results. Decimals stay strings, exactly as the database returns them.
export interface LiftRow extends LiftKey {
  computedOn: string;
  withN: number;
  withoutN: number;
  winRateWith: string;
  winRateWithout: string;
  lift: string | null;
  ciLow: string | null;
  ciHigh: string | null;
}

// The Lift row as kept inside insights.evidence, so an Insight can be traced and re-checked later.
export interface EvidenceLiftRow {
  id: string;
  computed_on: string;
  basis: LiftBasis;
  app_id: string;
  os: "android" | "ios";
  platform_code: string;
  cohort_age: string;
  attribute: string;
  value: string;
  with_n: number;
  without_n: number;
  win_rate_with: string;
  win_rate_without: string;
  lift: string | null;
  ci_low: string | null;
  ci_high: string | null;
}

export interface InsightEvidence {
  lift_ids: string[];
  lift: EvidenceLiftRow[];
}

export interface InsightScopeValue {
  app_id: string;
  os: "android" | "ios";
  platform: string;
}

export interface NewInsight {
  scope: InsightScopeValue;
  statementCode: string;
  params: Record<string, unknown>;
  evidence: InsightEvidence;
  aiTextVi: string;
  createdByRun: string;
}

export interface ActiveInsight {
  id: string;
  status: "proposed" | "confirmed";
  direction: LiftDirection;
  evidenceKeys: readonly LiftKey[];
}

export interface InsightStore {
  latestComputedOn(): Promise<string | null>;
  // Lift rows of that day whose confidence interval excludes 1 (the Lift is a real difference, not noise).
  notableLift(computedOn: string): Promise<LiftRow[]>;
  // The rows of that day for the given keys; a key with no row that day is simply absent.
  liftRows(computedOn: string, keys: readonly LiftKey[]): Promise<LiftRow[]>;
  activeInsights(): Promise<ActiveInsight[]>;
  // Coverage keys (see coverageKey) of Insights that must not be proposed again.
  coveredKeys(): Promise<ReadonlySet<string>>;
  // Retires a proposed or confirmed Insight and writes the audit row. False when it was not active any more.
  autoRetire(id: string, reason: string): Promise<boolean>;
  // Inserts a proposed Insight unless an equivalent one already covers it. False when it was skipped.
  insertProposed(insight: NewInsight): Promise<boolean>;
}
