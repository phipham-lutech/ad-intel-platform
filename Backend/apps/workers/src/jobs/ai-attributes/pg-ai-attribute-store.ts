import {
  CREATIVE_ATTRIBUTES,
  NUMERIC_ATTRIBUTE,
  isCreativeAttribute,
  type AttributeCatalog,
  type CreativeAttribute,
} from "@adintel/shared";

import { APPLY_MIN_THOUSANDTHS } from "./policy";
import { PROVIDER_WIDE_FAILURE } from "./types";

import type {
  AiAttributeCandidate,
  AiAttributeStore,
  AnalysisFailureReason,
  AnalysisWrite,
  CandidateQuery,
  ClaimRequest,
  MediaKind,
  NameRatioWrite,
  NamedCreative,
} from "./types";
import type { Pool } from "pg";

const APPLY_MIN_CONFIDENCE = (APPLY_MIN_THOUSANDTHS / 1000).toFixed(3);

interface CandidateRow {
  creative_id: string;
  display_name: string;
  media_kind: MediaKind | null;
  spend_usd: string;
  is_label_candidate: boolean;
  thumbnail_url: string;
}

// Whether the analysis row `an` lets a run (re)claim the Creative at $now: no row, an analysis by another prompt
// version, an expired lease, a provider-wide failure past its short cool-down, or a Creative-specific failure under
// the cap and past its cool-down. Shared by the candidate query and the claim so both apply the same rule.
function claimable(
  an: string,
  p: { now: string; version: string; maxAttempts: string; retrySecs: string; providerSecs: string },
): string {
  const since = (secs: string): string => `${p.now}::timestamptz - make_interval(secs => ${secs}::double precision)`;
  return `(${an}.creative_id IS NULL
          OR (${an}.status = 'analyzed' AND ${an}.prompt_version IS DISTINCT FROM ${p.version}::text)
          OR (${an}.status = 'in_progress' AND ${an}.lease_until <= ${p.now}::timestamptz)
          OR (${an}.status = 'failed' AND ${an}.failure_reason = '${PROVIDER_WIDE_FAILURE}'
              AND ${an}.updated_at <= ${since(p.providerSecs)})
          OR (${an}.status = 'failed' AND ${an}.failure_reason <> '${PROVIDER_WIDE_FAILURE}'
              AND ${an}.attempts < ${p.maxAttempts}::integer
              AND ${an}.updated_at <= ${since(p.retrySecs)}))`;
}

// Candidate rule (FR-AI-03): lifetime Spend from agg_creative_daily at or above the threshold, or the latest creative
// Evaluation labelled candidate; at least one Attribute has no effective value with confidence >= 0.9; no analysis
// row by the current prompt version, leased or still cooling down; and a thumbnail to show the model.
const CANDIDATES_SQL = `
  SELECT c.id AS creative_id,
         c.display_name,
         k.kind AS media_kind,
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
      SELECT pm.kind
        FROM platform_media pm
       WHERE pm.creative_id = c.id
       ORDER BY CASE pm.kind WHEN 'video' THEN 0 WHEN 'playable' THEN 1 ELSE 2 END, pm.created_at DESC, pm.id
       LIMIT 1
    ) k ON true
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
     AND ${claimable("an", { now: "$4", version: "$7", maxAttempts: "$3", retrySecs: "$5", providerSecs: "$6" })}
     AND (SELECT COUNT(*) FROM creative_attributes_effective e
           WHERE e.creative_id = c.id AND e.confidence >= ${APPLY_MIN_CONFIDENCE})
         < ${String(CREATIVE_ATTRIBUTES.length)}
   ORDER BY COALESCE(s.spend_usd, 0) DESC, c.id
   LIMIT $2`;

const NAME_RATIO_CONFIDENCE = "0.950";

// Every Creative, whatever its Spend, whose name holds a width x height token and that has no aspect_ratio from a
// source that outranks or equals naming. Names whose token is not an active catalog value come back each tick; there
// are few of them, and reading them again is cheaper than remembering them.
const RATIO_NAMES_SQL = `
  SELECT c.id::text AS creative_id, c.display_name
    FROM creatives c
   WHERE c.display_name ~* '(^|[^0-9])[0-9]{1,4} ?[x:×] ?[0-9]{1,4}([^0-9]|$)'
     AND NOT EXISTS (
       SELECT 1 FROM creative_attributes ca
        WHERE ca.creative_id = c.id AND ca.attribute = 'aspect_ratio'
          AND ca.source IN ('manual', 'enrichment', 'naming')
     )`;

// A naming row without a convention version; an active Naming Convention that matches the name replaces it later.
const SAVE_RATIOS_SQL = `
  INSERT INTO creative_attributes (creative_id, attribute, source, value, confidence)
  SELECT entry.creative_id, 'aspect_ratio', 'naming', entry.value, ${NAME_RATIO_CONFIDENCE}
    FROM unnest($1::uuid[], $2::text[]) AS entry (creative_id, value)
  ON CONFLICT (creative_id, attribute, source) DO NOTHING`;

export class PgAiAttributeStore implements AiAttributeStore {
  constructor(private readonly pool: Pool) {}

  async ratioNameCandidates(): Promise<NamedCreative[]> {
    const result = await this.pool.query<{ creative_id: string; display_name: string }>(RATIO_NAMES_SQL);
    return result.rows.map((row) => ({ creativeId: row.creative_id, displayName: row.display_name }));
  }

  async saveNameRatios(writes: readonly NameRatioWrite[]): Promise<number> {
    const result = await this.pool.query(SAVE_RATIOS_SQL, [
      writes.map((write) => write.creativeId),
      writes.map((write) => write.value),
    ]);
    return result.rowCount ?? 0;
  }

  async pickCandidates(query: CandidateQuery): Promise<AiAttributeCandidate[]> {
    const picked = await this.pool.query<CandidateRow>(CANDIDATES_SQL, [
      query.minSpendUsd,
      query.limit,
      query.maxFailedAttempts,
      query.now,
      query.retryAfterMs / 1000,
      query.providerRetryAfterMs / 1000,
      query.promptVersion,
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
      displayName: row.display_name,
      mediaKind: row.media_kind,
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

  async claim(request: ClaimRequest): Promise<string | null> {
    const claimed = await this.pool.query<{ claim_id: string }>(
      `INSERT INTO creative_ai_analyses AS an (creative_id, status, attempts, claim_id, lease_until, updated_at)
       VALUES ($1, 'in_progress', 0, gen_random_uuid(),
               $2::timestamptz + make_interval(secs => $3::double precision), $2)
       ON CONFLICT (creative_id) DO UPDATE
         SET status = 'in_progress', claim_id = EXCLUDED.claim_id, lease_until = EXCLUDED.lease_until
       WHERE ${claimable("an", { now: "$2", version: "$7", maxAttempts: "$4", retrySecs: "$5", providerSecs: "$6" })}
       RETURNING claim_id::text`,
      [
        request.creativeId,
        request.now,
        request.leaseMs / 1000,
        request.maxFailedAttempts,
        request.retryAfterMs / 1000,
        request.providerRetryAfterMs / 1000,
        request.promptVersion,
      ],
    );
    return claimed.rows[0]?.claim_id ?? null;
  }

  async saveAnalysis(write: AnalysisWrite): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const claimed = await client.query(
        `UPDATE creative_ai_analyses
            SET status = 'analyzed', failure_reason = NULL, claim_id = NULL, lease_until = NULL,
                ai_run_id = $3, prompt_version = $4, applied_count = $5, queued_count = $6, discarded_count = $7,
                summary = $8, updated_at = now()
          WHERE creative_id = $1 AND claim_id = $2 AND status = 'in_progress'
          RETURNING creative_id`,
        [
          write.creativeId,
          write.claimId,
          write.aiRunId,
          write.promptVersion,
          write.applied,
          write.queued,
          write.discarded,
          write.summary,
        ],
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

  async recordFailure(claimId: string, reason: AnalysisFailureReason, now: Date): Promise<void> {
    await this.pool.query(
      `UPDATE creative_ai_analyses
          SET status = 'failed', failure_reason = $2, updated_at = $3, claim_id = NULL, lease_until = NULL,
              attempts = attempts + CASE WHEN $2 = '${PROVIDER_WIDE_FAILURE}' THEN 0 ELSE 1 END
        WHERE claim_id = $1 AND status = 'in_progress'`,
      [claimId, reason, now],
    );
  }

  // A row with neither a failure nor a prompt version was created by the claim, so it is removed; an earlier failure
  // is restored with its reason and cool-down untouched, and an earlier analysis (by an older prompt version) as it
  // was. saveAnalysis clears failure_reason and recordFailure sets it, so failure_reason tells which came last.
  async release(claimId: string): Promise<void> {
    await this.pool.query(
      `WITH gone AS (
         DELETE FROM creative_ai_analyses
          WHERE claim_id = $1 AND status = 'in_progress' AND failure_reason IS NULL AND prompt_version IS NULL
          RETURNING creative_id
       )
       UPDATE creative_ai_analyses
          SET status = CASE WHEN failure_reason IS NULL THEN 'analyzed' ELSE 'failed' END,
              claim_id = NULL, lease_until = NULL
        WHERE claim_id = $1 AND status = 'in_progress' AND (failure_reason IS NOT NULL OR prompt_version IS NOT NULL)`,
      [claimId],
    );
  }
}
