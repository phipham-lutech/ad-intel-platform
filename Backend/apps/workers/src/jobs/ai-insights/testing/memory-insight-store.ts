import { randomUUID } from "node:crypto";

import { coverageKey, liftKeyText } from "../lift-math";

import type { ActiveInsight, InsightStore, LiftDirection, LiftKey, LiftRow, NewInsight } from "../types";

export interface MemoryInsight extends NewInsight {
  id: string;
  status: "proposed" | "confirmed" | "retired";
  reviewedBy: string | null;
  autoRetiredReason: string | null;
}

export interface MemoryAuditEntry {
  actorLabel: string;
  action: string;
  entityId: string;
  before: string;
  after: string;
}

const DIRECTION_OF_CODE: Readonly<Record<string, LiftDirection>> = {
  ATTRIBUTE_VALUE_OUTPERFORMS: "outperforms",
  ATTRIBUTE_VALUE_UNDERPERFORMS: "underperforms",
};

// The InsightStore on plain arrays, with the same coverage and retire rules as PgInsightStore.
export class MemoryInsightStore implements InsightStore {
  lift: LiftRow[] = [];
  readonly insights: MemoryInsight[] = [];
  readonly audit: MemoryAuditEntry[] = [];

  latestComputedOn(): Promise<string | null> {
    const days = this.lift.map((row) => row.computedOn).sort();
    return Promise.resolve(days.at(-1) ?? null);
  }

  notableLift(computedOn: string): Promise<LiftRow[]> {
    return Promise.resolve(
      this.lift.filter((row) => {
        if (row.computedOn !== computedOn || row.lift === null) return false;
        return (row.ciLow !== null && Number(row.ciLow) > 1) || (row.ciHigh !== null && Number(row.ciHigh) < 1);
      }),
    );
  }

  liftRows(computedOn: string, keys: readonly LiftKey[]): Promise<LiftRow[]> {
    const wanted = new Set(keys.map(liftKeyText));
    return Promise.resolve(this.lift.filter((row) => row.computedOn === computedOn && wanted.has(liftKeyText(row))));
  }

  activeInsights(): Promise<ActiveInsight[]> {
    return Promise.resolve(
      this.insights.flatMap((insight): ActiveInsight[] => {
        const direction = DIRECTION_OF_CODE[insight.statementCode];
        if (insight.status === "retired" || direction === undefined) return [];
        return [
          {
            id: insight.id,
            status: insight.status,
            direction,
            evidenceKeys: insight.evidence.lift.map((item) => ({
              basis: item.basis,
              appId: item.app_id,
              os: item.os,
              platformCode: item.platform_code,
              cohortAge: item.cohort_age,
              attribute: item.attribute,
              value: item.value,
            })),
          },
        ];
      }),
    );
  }

  coveredKeys(): Promise<ReadonlySet<string>> {
    return Promise.resolve(
      new Set(
        this.insights.filter((insight) => this.covers(insight)).flatMap((insight) => this.coverageOf(insight) ?? []),
      ),
    );
  }

  autoRetire(id: string, reason: string): Promise<boolean> {
    const index = this.insights.findIndex((insight) => insight.id === id);
    const found = this.insights[index];
    if (found === undefined || found.status === "retired") return Promise.resolve(false);
    this.insights[index] = { ...found, status: "retired", autoRetiredReason: reason };
    this.audit.push({
      actorLabel: "system:ai-insights",
      action: "SYSTEM retire insight",
      entityId: id,
      before: found.status,
      after: "retired",
    });
    return Promise.resolve(true);
  }

  insertProposed(insight: NewInsight): Promise<boolean> {
    const key = this.coverageOf(insight);
    if (key !== null && this.insights.some((existing) => this.covers(existing) && this.coverageOf(existing) === key)) {
      return Promise.resolve(false);
    }
    this.insights.push({
      ...insight,
      id: randomUUID(),
      status: "proposed",
      reviewedBy: null,
      autoRetiredReason: null,
    });
    return Promise.resolve(true);
  }

  // Proposed, confirmed, or retired by a person; a retirement by the system does not block a new proposal.
  private covers(insight: MemoryInsight): boolean {
    return insight.status !== "retired" || (insight.reviewedBy !== null && insight.autoRetiredReason === null);
  }

  private coverageOf(insight: NewInsight): string | null {
    const direction = DIRECTION_OF_CODE[insight.statementCode];
    const { basis, attribute, value } = insight.params;
    if (direction === undefined || typeof basis !== "string") return null;
    if (typeof attribute !== "string" || typeof value !== "string") return null;
    return coverageKey({
      appId: insight.scope.app_id,
      os: insight.scope.os,
      platform: insight.scope.platform,
      basis,
      attribute,
      value,
      direction,
    });
  }
}
