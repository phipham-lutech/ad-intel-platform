import {
  CREATIVE_ATTRIBUTES,
  NUMERIC_ATTRIBUTE,
  isCreativeAttribute,
  type AttributeCatalog,
  type CreativeAttribute,
} from "@adintel/shared";

import { APPLY_MIN_THOUSANDTHS } from "./policy";

import type {
  AiAttributeCandidate,
  AiAttributeStore,
  AnalysisFailureReason,
  AnalysisWrite,
  CandidateQuery,
} from "./types";
import type { Pool } from "pg";

const APPLY_MIN_CONFIDENCE = (APPLY_MIN_THOUSANDTHS / 1000).toFixed(3);

interface CandidateRow {
  creative_id: string;
  spend_usd: string;
  is_label_candidate: boolean;
  thumbnail_url: string;
}

// Candidate rule (FR-AI-03): lifetime Spend from agg_creative_daily at or above the threshold, or the latest creative
// Evaluation labelled candidate; at least one of the 10 Attributes has no effective value with confidence >= 0.9; no
// analysis row that is final or still cooling down; and a thumbnail to show the model.
const CANDIDATES_SQL = `
  SELECT c.id AS creative_id,
         COALESCE(s.spend_usd, 0)::text AS spend_usd,
         COALESCE(l.is_candidate, false) AS is_label_candidate,
         t.thumbnail_url
    FROM creatives c
    CROSS JOIN LATERAL (
      SELECT pm.thumbnail_url
        FROM platform_media pm
       WHERE pm.creative_id = c.id AND pm.thumbnail_url IS NOT NULL
       ORDER BY (pm.kind = 'image') DESC, pm.created_at DESC, pm.id
       LIMIT 1
    ) t
    LEFT JOIN LATERAL (
      SELECT SUM(a.spend_usd) AS spend_usd FROM agg_creative_daily a WHERE a.creative_id = c.id
    ) s ON true
    LEFT JOIN LATERAL (
      SELECT bool_or(e.label = 'candidate') AS is_candidate
        FROM evaluations e
       WHERE e.level = 'creative' AND e.subject_id = c.id
         AND e.eval_date = (
           SELECT MAX(x.eval_date) FROM evaluations x WHERE x.level = 'creative' AND x.subject_id = c.id
         )
    ) l ON true
    LEFT JOIN creative_ai_analyses an ON an.creative_id = c.id
   WHERE (COALESCE(s.spend_usd, 0) >= $1::numeric OR COALESCE(l.is_candidate, false))
     AND (an.creative_id IS NULL
          OR (an.status = 'failed' AND an.attempts < $3
              AND an.updated_at <= $4::timestamptz - make_interval(secs => $5::double precision)))
     AND (SELECT COUNT(*) FROM creative_attributes_effective e
           WHERE e.creative_id = c.id AND e.confidence >= ${APPLY_MIN_CONFIDENCE})
         < ${String(CREATIVE_ATTRIBUTES.length)}
   ORDER BY COALESCE(s.spend_usd, 0) DESC, c.id
   LIMIT $2`;

export class PgAiAttributeStore implements AiAttributeStore {
  constructor(private readonly pool: Pool) {}

  async pickCandidates(query: CandidateQuery): Promise<AiAttributeCandidate[]> {
    const picked = await this.pool.query<CandidateRow>(CANDIDATES_SQL, [
      query.minSpendUsd,
      query.limit,
      query.maxFailedAttempts,
      query.now,
      query.retryAfterMs / 1000,
    ]);
    if (picked.rows.length === 0) return [];
    const reliable = await this.pool.query<{ creative_id: string; attribute: string }>(
      `SELECT creative_id, attribute FROM creative_attributes_effective
        WHERE creative_id = ANY($1::uuid[]) AND confidence >= ${APPLY_MIN_CONFIDENCE}`,
      [picked.rows.map((row) => row.creative_id)],
    );
    const covered = new Map<string, Set<string>>();
    for (const row of reliable.rows) {
      const set = covered.get(row.creative_id) ?? new Set<string>();
      set.add(row.attribute);
      covered.set(row.creative_id, set);
    }
    return picked.rows.map((row) => ({
      creativeId: row.creative_id,
      spendUsd: row.spend_usd,
      isLabelCandidate: row.is_label_candidate,
      thumbnailUrl: row.thumbnail_url,
      wanted: CREATIVE_ATTRIBUTES.filter((attribute) => !covered.get(row.creative_id)?.has(attribute)),
    }));
  }

  async activeCatalog(): Promise<AttributeCatalog> {
    const result = await this.pool.query<{ attribute: string; value: string }>(
      "SELECT attribute, value FROM creative_attribute_values WHERE status = 'active' ORDER BY attribute, value",
    );
    const catalog: Partial<Record<CreativeAttribute, string[]>> = {};
    for (const row of result.rows) {
      if (!isCreativeAttribute(row.attribute) || row.attribute === NUMERIC_ATTRIBUTE) continue;
      (catalog[row.attribute] ??= []).push(row.value);
    }
    return catalog;
  }

  async saveAnalysis(write: AnalysisWrite): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const claimed = await client.query(
        `INSERT INTO creative_ai_analyses
           (creative_id, status, attempts, ai_run_id, prompt_version, applied_count, queued_count, discarded_count)
         VALUES ($1, 'analyzed', 1, $2, $3, $4, $5, $6)
         ON CONFLICT (creative_id) DO UPDATE
           SET status = 'analyzed', attempts = creative_ai_analyses.attempts + 1, failure_reason = NULL,
               ai_run_id = EXCLUDED.ai_run_id, prompt_version = EXCLUDED.prompt_version,
               applied_count = EXCLUDED.applied_count, queued_count = EXCLUDED.queued_count,
               discarded_count = EXCLUDED.discarded_count, updated_at = now()
         WHERE creative_ai_analyses.status = 'failed'
         RETURNING creative_id`,
        [write.creativeId, write.aiRunId, write.promptVersion, write.applied, write.queued, write.discarded],
      );
      if (claimed.rowCount === 0) {
        await client.query("ROLLBACK");
        return false;
      }
      for (const row of write.rows) {
        await client.query(
          `INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
           VALUES ($1, $2, 'ai', $3, $4)
           ON CONFLICT (creative_id, attribute, source) DO UPDATE
             SET value = EXCLUDED.value, confidence = EXCLUDED.confidence, updated_at = now()`,
          [write.creativeId, row.attribute, row.value, row.confidence],
        );
      }
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async recordFailure(creativeId: string, reason: AnalysisFailureReason, now: Date): Promise<void> {
    await this.pool.query(
      `INSERT INTO creative_ai_analyses (creative_id, status, attempts, failure_reason, updated_at)
       VALUES ($1, 'failed', 1, $2, $3)
       ON CONFLICT (creative_id) DO UPDATE
         SET attempts = creative_ai_analyses.attempts + 1, failure_reason = EXCLUDED.failure_reason,
             updated_at = EXCLUDED.updated_at
       WHERE creative_ai_analyses.status = 'failed'`,
      [creativeId, reason, now],
    );
  }
}
