import { Inject, Injectable } from "@nestjs/common";

import { insightErrors } from "./insights.errors";
import { INSIGHT_REPOSITORY } from "./insights.repository";
import {
  decodeInsightCursor,
  encodeInsightCursor,
  insightIdSchema,
  insightListSchema,
  insightReviewSchema,
} from "./insights.schemas";
import { REVIEWABLE_FROM } from "./insights.types";
import { parseBody } from "../iam/auth/auth.schemas";

import type { InsightRepository } from "./insights.repository";
import type { InsightRecord, InsightStatus } from "./insights.types";
import type { AccessContext } from "../iam/rbac/access-context";

// The shape of the contract's Insight, as plain data.
export interface InsightBody {
  id: string;
  status: InsightStatus;
  scope: { app_id: string | null; os: "android" | "ios" | null; platform: string | null };
  statement_code: string;
  params: Record<string, unknown>;
  evidence_lift_ids: string[];
  ai_text_vi: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface InsightPageBody {
  items: InsightBody[];
  next_cursor: string | null;
}

export interface ReviewOutcome {
  readonly body: InsightBody;
  readonly before: InsightStatus;
}

function toBody(record: InsightRecord): InsightBody {
  return {
    id: record.id,
    status: record.status,
    scope: { app_id: record.scope.appId, os: record.scope.os, platform: record.scope.platform },
    statement_code: record.statementCode,
    params: { ...record.params },
    evidence_lift_ids: [...record.evidenceLiftIds],
    ai_text_vi: record.aiTextVi,
    reviewed_by: record.reviewedBy,
    reviewed_at: record.reviewedAt === null ? null : record.reviewedAt.toISOString(),
    created_at: record.createdAt.toISOString(),
  };
}

@Injectable()
export class InsightsService {
  constructor(@Inject(INSIGHT_REPOSITORY) private readonly repository: InsightRepository) {}

  async list(access: AccessContext, rawQuery: unknown): Promise<InsightPageBody> {
    const query = parseBody(insightListSchema, rawQuery);
    const rows = await this.repository.list(access.appScope, {
      limit: query.limit,
      ...(query.status === undefined ? {} : { status: query.status }),
      ...(query.app_id === undefined ? {} : { appId: query.app_id }),
      ...(query.cursor === undefined ? {} : { after: decodeInsightCursor(query.cursor) }),
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map(toBody),
      next_cursor:
        rows.length > query.limit && last !== undefined
          ? encodeInsightCursor({ createdKey: last.createdKey, id: last.id })
          : null,
    };
  }

  // Confirms or retires an Insight on behalf of the signed-in user. Only the operator's own decision lands here: the
  // system retires a weakened Insight in the ai-insights job, which writes its own audit row.
  async review(access: AccessContext, rawId: string, rawBody: unknown): Promise<ReviewOutcome> {
    const { id } = parseBody(insightIdSchema, { id: rawId });
    const { status } = parseBody(insightReviewSchema, rawBody);
    const found = await this.repository.findById(id, access.appScope);
    if (found === null) throw insightErrors.notFound();
    if (!REVIEWABLE_FROM[status].includes(found.status)) throw insightErrors.notReviewable(found.status, status);
    const reviewed = await this.repository.review(id, status, access.userId, access.appScope);
    // Someone else moved it between the read and the write.
    if (reviewed === null) throw insightErrors.notReviewable(found.status, status);
    return { body: toBody(reviewed), before: found.status };
  }
}
