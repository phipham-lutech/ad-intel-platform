import { commonV1, llmRecommendationOutputV1 } from "@adintel/contracts";
import { z } from "zod";

import { AppScope } from "../../iam/rbac/app-scope";
import { scopedQuery } from "../../iam/rbac/scoped-query";

import type { RecommendationRepository } from "./recommendations.repository";
import type {
  DecisionStatus,
  EvaluationForRecommendation,
  NewRecommendation,
  StoredRecommendation,
} from "./recommendations.types";
import type { Queryable } from "../../iam/rbac/scoped-query";

const evaluationRow = z.object({ id: z.string(), level: commonV1.Level, app_id: z.string(), label: commonV1.Label });

const recommendationRow = z.object({
  id: z.string(),
  evaluation_id: z.string(),
  ai_run_id: z.string(),
  verdict: llmRecommendationOutputV1.LlmRecommendationOutputVerdict,
  claims: z.array(llmRecommendationOutputV1.Statement),
  counter_evidence: z.array(llmRecommendationOutputV1.Statement),
  actions: z.array(llmRecommendationOutputV1.Action),
  status: z.enum(["shown", "accepted", "rejected"]),
  decided_by: z.string().nullable(),
  created_at: z.date(),
  verifier_result: z.string(),
  level: commonV1.Level,
  app_id: z.string(),
});

const SELECT_RECOMMENDATION = `
  SELECT r.id::text AS id, r.evaluation_id::text AS evaluation_id, r.ai_run_id::text AS ai_run_id, r.verdict,
         r.claims, r.counter_evidence, r.actions, r.status, r.decided_by::text AS decided_by, r.created_at,
         ar.verifier_result, e.level, e.app_id::text AS app_id
  FROM recommendations r
  JOIN evaluations e ON e.id = r.evaluation_id
  JOIN ai_runs ar ON ar.id = r.ai_run_id
  WHERE r.id = $1 AND {app_scope}`;

function toStored(row: z.output<typeof recommendationRow>): StoredRecommendation {
  return {
    id: row.id,
    evaluationId: row.evaluation_id,
    aiRunId: row.ai_run_id,
    verdict: row.verdict,
    claims: row.claims,
    counterEvidence: row.counter_evidence,
    actions: row.actions,
    status: row.status,
    decidedBy: row.decided_by,
    createdAt: row.created_at,
    // Only a run the verifier accepted counts as verified; a run never marked is treated as not verified.
    verifierResult: row.verifier_result === "passed" ? "passed" : "rejected",
    level: row.level,
    appId: row.app_id,
  };
}

export class PgRecommendationRepository implements RecommendationRepository {
  constructor(private readonly db: Queryable) {}

  async findEvaluation(id: string, scope: AppScope): Promise<EvaluationForRecommendation | null> {
    const rows = await scopedQuery(
      this.db,
      scope,
      "app_id",
      "SELECT id::text AS id, level, app_id::text AS app_id, label FROM evaluations WHERE id = $1 AND {app_scope}",
      [id],
    );
    const row = rows[0];
    if (row === undefined) return null;
    const parsed = evaluationRow.parse(row);
    return { id: parsed.id, level: parsed.level, appId: parsed.app_id, label: parsed.label };
  }

  async insert(recommendation: NewRecommendation): Promise<StoredRecommendation> {
    const inserted = await this.db.query<{ id: string }>(
      `INSERT INTO recommendations (evaluation_id, ai_run_id, verdict, claims, counter_evidence, actions)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb)
       RETURNING id::text AS id`,
      [
        recommendation.evaluationId,
        recommendation.aiRunId,
        recommendation.verdict,
        JSON.stringify(recommendation.claims),
        JSON.stringify(recommendation.counterEvidence),
        JSON.stringify(recommendation.actions),
      ],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) throw new Error("INSERT recommendations did not return an id");
    return this.reload(id);
  }

  async findById(id: string, scope: AppScope): Promise<StoredRecommendation | null> {
    const rows = await scopedQuery(this.db, scope, "e.app_id", SELECT_RECOMMENDATION, [id]);
    const row = rows[0];
    return row === undefined ? null : toStored(recommendationRow.parse(row));
  }

  async decide(id: string, status: DecisionStatus, userId: string): Promise<StoredRecommendation | null> {
    const updated = await this.db.query<{ id: string }>(
      `UPDATE recommendations SET status = $2, decided_by = $3
       WHERE id = $1 AND status = 'shown'
       RETURNING id::text AS id`,
      [id, status, userId],
    );
    return updated.rows[0] === undefined ? null : this.reload(id);
  }

  private async reload(id: string): Promise<StoredRecommendation> {
    const found = await this.findById(id, AppScope.all());
    if (found === null) throw new Error(`recommendation ${id} vanished after a write`);
    return found;
  }
}
