import { randomUUID } from "node:crypto";

import { REVIEWABLE_FROM } from "../insights.types";

import type { AppScope } from "../../iam/rbac/app-scope";
import type { InsightRepository } from "../insights.repository";
import type { InsightListFilter, InsightRecord, InsightReviewStatus } from "../insights.types";

export class MemoryInsightRepository implements InsightRepository {
  readonly insights = new Map<string, InsightRecord>();
  private tick = 0;

  add(overrides: Partial<InsightRecord> = {}): InsightRecord {
    // Each call is one second after the previous, so the order newest first is the reverse of insertion.
    const createdAt = new Date(Date.UTC(2026, 11, 13, 9, 0, this.tick));
    this.tick += 1;
    const record: InsightRecord = {
      id: randomUUID(),
      status: "proposed",
      scope: { appId: null, os: "android", platform: "meta" },
      statementCode: "ATTRIBUTE_VALUE_OUTPERFORMS",
      params: { attribute: "hook_type", value: "question", lift: "1.4207" },
      evidenceLiftIds: [randomUUID()],
      aiTextVi: "Creative có Hook dạng câu hỏi có Win Rate cao hơn, Lift 1.42.",
      reviewedBy: null,
      reviewedAt: null,
      createdAt,
      createdKey: createdAt.toISOString(),
      ...overrides,
    };
    this.insights.set(record.id, record);
    return record;
  }

  list(scope: AppScope, filter: InsightListFilter): Promise<InsightRecord[]> {
    const rows = [...this.insights.values()]
      .filter((row) => scope.allows(row.scope.appId))
      .filter((row) => filter.status === undefined || row.status === filter.status)
      .filter((row) => filter.appId === undefined || row.scope.appId === filter.appId)
      .sort((a, b) =>
        a.createdKey === b.createdKey ? b.id.localeCompare(a.id) : b.createdKey.localeCompare(a.createdKey),
      )
      .filter((row) => {
        const { after } = filter;
        if (after === undefined) return true;
        return row.createdKey < after.createdKey || (row.createdKey === after.createdKey && row.id < after.id);
      });
    return Promise.resolve(rows.slice(0, filter.limit + 1));
  }

  findById(id: string, scope: AppScope): Promise<InsightRecord | null> {
    const found = this.insights.get(id);
    return Promise.resolve(found !== undefined && scope.allows(found.scope.appId) ? found : null);
  }

  review(id: string, status: InsightReviewStatus, userId: string, scope: AppScope): Promise<InsightRecord | null> {
    const found = this.insights.get(id);
    if (found === undefined || !scope.allows(found.scope.appId)) return Promise.resolve(null);
    if (!REVIEWABLE_FROM[status].includes(found.status)) return Promise.resolve(null);
    const reviewed: InsightRecord = { ...found, status, reviewedBy: userId, reviewedAt: new Date() };
    this.insights.set(id, reviewed);
    return Promise.resolve(reviewed);
  }
}
