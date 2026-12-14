import { commonV1 } from "@adintel/contracts";
import { z } from "zod";

import { REVIEWABLE_FROM } from "./insights.types";
import { AppScope } from "../iam/rbac/app-scope";
import { scopedQuery } from "../iam/rbac/scoped-query";

import type { InsightRepository } from "./insights.repository";
import type { InsightListFilter, InsightRecord, InsightReviewStatus } from "./insights.types";
import type { Queryable } from "../iam/rbac/scoped-query";

const scopeSchema = z.object({
  app_id: z.string().nullish(),
  os: commonV1.Os.nullish(),
  platform: z.string().nullish(),
});

const insightRow = z.object({
  id: z.string(),
  status: z.enum(["proposed", "confirmed", "retired"]),
  scope: scopeSchema,
  statement_code: z.string(),
  params: z.record(z.string(), z.unknown()),
  lift_ids: z.array(z.string()).nullable(),
  ai_text_vi: z.string().nullable(),
  reviewed_by: z.string().nullable(),
  reviewed_at: z.date().nullable(),
  created_at: z.date(),
  created_key: z.string(),
});

// insights keeps its App inside the scope document; this view gives it a column the App Scope filter can use.
const INSIGHT_VIEW = `
  (SELECT i.*, NULLIF(i.scope->>'app_id', '')::uuid AS app_id FROM insights i)`;

const SELECT_COLUMNS = `
  i.id::text AS id, i.status, i.scope, i.statement_code, i.params, i.evidence->'lift_ids' AS lift_ids, i.ai_text_vi,
  i.reviewed_by::text AS reviewed_by, i.reviewed_at, i.created_at, i.created_at::text AS created_key`;

function toRecord(raw: unknown): InsightRecord {
  const row = insightRow.parse(raw);
  return {
    id: row.id,
    status: row.status,
    scope: { appId: row.scope.app_id ?? null, os: row.scope.os ?? null, platform: row.scope.platform ?? null },
    statementCode: row.statement_code,
    params: row.params,
    evidenceLiftIds: row.lift_ids ?? [],
    aiTextVi: row.ai_text_vi,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    createdKey: row.created_key,
  };
}

export class PgInsightRepository implements InsightRepository {
  constructor(private readonly db: Queryable) {}

  async list(scope: AppScope, filter: InsightListFilter): Promise<InsightRecord[]> {
    const values: unknown[] = [];
    const conditions: string[] = ["{app_scope}"];
    const bind = (value: unknown): string => {
      values.push(value);
      return `$${String(values.length)}`;
    };
    if (filter.status !== undefined) conditions.push(`i.status = ${bind(filter.status)}`);
    if (filter.appId !== undefined) conditions.push(`i.app_id = ${bind(filter.appId)}::uuid`);
    if (filter.after !== undefined) {
      const created = bind(filter.after.createdKey);
      const id = bind(filter.after.id);
      conditions.push(`(i.created_at, i.id) < (${created}::timestamptz, ${id}::uuid)`);
    }
    // The scope placeholder takes the next position after these, so the limit is bound last through the text.
    const limit = Math.trunc(filter.limit) + 1;
    const rows = await scopedQuery(
      this.db,
      scope,
      "i.app_id",
      `SELECT ${SELECT_COLUMNS} FROM ${INSIGHT_VIEW} i
       WHERE ${conditions.join(" AND ")}
       ORDER BY i.created_at DESC, i.id DESC
       LIMIT ${String(limit)}`,
      values,
    );
    return rows.map(toRecord);
  }

  async findById(id: string, scope: AppScope): Promise<InsightRecord | null> {
    const rows = await scopedQuery(
      this.db,
      scope,
      "i.app_id",
      `SELECT ${SELECT_COLUMNS} FROM ${INSIGHT_VIEW} i WHERE i.id = $1 AND {app_scope}`,
      [id],
    );
    const row = rows[0];
    return row === undefined ? null : toRecord(row);
  }

  async review(
    id: string,
    status: InsightReviewStatus,
    userId: string,
    scope: AppScope,
  ): Promise<InsightRecord | null> {
    const rows = await scopedQuery<{ id: string }>(
      this.db,
      scope,
      "v.app_id",
      `UPDATE insights SET status = $2, reviewed_by = $3, reviewed_at = now()
       WHERE id = $1 AND status = ANY($4::text[])
         AND id IN (SELECT v.id FROM ${INSIGHT_VIEW} v WHERE {app_scope})
       RETURNING id::text AS id`,
      [id, status, userId, [...REVIEWABLE_FROM[status]]],
    );
    if (rows[0] === undefined) return null;
    return this.findById(id, AppScope.all());
  }
}
