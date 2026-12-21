import { videoFactsSchema, type VideoFacts } from "@adintel/shared";

import type { CandidateQuery, ReadyWrite, VideoCandidate, VideoFactsFailure, VideoFactsStore } from "./types";
import type { Pool } from "pg";

// A failed video is tried again later, except after MAX_ATTEMPTS: a file Meta will not hand over or that is too long
// stays failed for a week, anything else (model, timeout, network of the file) comes back after a few hours.
export const MAX_ATTEMPTS = 5;
export const PERMANENT_RETRY_SECS = 7 * 24 * 60 * 60;
export const TRANSIENT_RETRY_SECS = 6 * 60 * 60;
const PERMANENT_FAILURES = ["too_long", "not_permitted", "unsupported_codec"];

// Spend is the Creative's total over the window, so a video shared by two Creatives takes the higher one. Facts of any
// source that are ready close the video; rows the Ads Management feed left pending, failed or not_video do not count.
const CANDIDATES_SQL = `
  WITH spend AS (
    SELECT a.creative_id, SUM(a.spend_usd) AS spend_usd
      FROM agg_creative_daily a
     WHERE a.reporting_date >= $2::date
     GROUP BY a.creative_id
    HAVING SUM(a.spend_usd) >= $1::numeric
  )
  SELECT pm.external_ref AS video_id, (array_agg(aa.external_id ORDER BY aa.external_id))[1] AS account_external_id,
         (array_agg(aa.credential_id ORDER BY aa.external_id))[1] AS credential_id,
         MAX(s.spend_usd)::text AS spend_usd
    FROM spend s
    JOIN platform_media pm ON pm.creative_id = s.creative_id AND pm.platform_code = 'meta' AND pm.kind = 'video'
    JOIN ad_accounts aa ON aa.id = pm.ad_account_id AND aa.credential_id IS NOT NULL
   WHERE NOT EXISTS (
           SELECT 1 FROM creative_video_facts f
            WHERE f.platform_code = 'meta' AND f.external_ref = pm.external_ref
              AND (f.status = 'ready'
                   OR (f.source = 'self' AND f.status = 'failed'
                       AND (f.attempts >= $5::integer
                            OR f.updated_at > $3::timestamptz - make_interval(secs =>
                                 CASE WHEN f.error = ANY($6::text[]) THEN $7::integer ELSE $4::integer END)))))
   GROUP BY pm.external_ref
   ORDER BY MAX(s.spend_usd) DESC, pm.external_ref
   LIMIT $8`;

const FIND_BY_SHA_SQL = `
  SELECT facts FROM creative_video_facts
   WHERE sha256 = $1 AND facts_version = $2 AND status = 'ready'
   ORDER BY analyzed_at DESC
   LIMIT 1`;

const SAVE_READY_SQL = `
  INSERT INTO creative_video_facts
    (platform_code, external_ref, status, error, facts_version, model, facts, analyzed_at, source_updated_at, source,
     sha256, attempts)
  VALUES ('meta', $1, 'ready', NULL, $2, $3, $4::jsonb, $5::timestamptz, $6::timestamptz, 'self', $7, 0)
  ON CONFLICT (platform_code, external_ref) DO UPDATE SET
    status = 'ready', error = NULL, facts_version = EXCLUDED.facts_version, model = EXCLUDED.model,
    facts = EXCLUDED.facts, analyzed_at = EXCLUDED.analyzed_at, source_updated_at = EXCLUDED.source_updated_at,
    source = 'self', sha256 = EXCLUDED.sha256, attempts = 0, updated_at = now()`;

// A ready row is never turned back into a failure by a late result.
const SAVE_FAILED_SQL = `
  INSERT INTO creative_video_facts
    (platform_code, external_ref, status, error, source_updated_at, source, attempts)
  VALUES ('meta', $1, 'failed', $2, $3::timestamptz, 'self', 1)
  ON CONFLICT (platform_code, external_ref) DO UPDATE SET
    status = 'failed', error = EXCLUDED.error, facts_version = NULL, model = NULL, facts = NULL, analyzed_at = NULL,
    source_updated_at = EXCLUDED.source_updated_at, sha256 = NULL,
    attempts = CASE WHEN creative_video_facts.source = 'self' THEN creative_video_facts.attempts + 1 ELSE 1 END,
    source = 'self', updated_at = now()
   WHERE creative_video_facts.status <> 'ready'`;

export class PgVideoFactsStore implements VideoFactsStore {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async candidates(query: CandidateQuery): Promise<VideoCandidate[]> {
    const result = await this.pool.query<{
      video_id: string;
      account_external_id: string;
      credential_id: string;
      spend_usd: string;
    }>(CANDIDATES_SQL, [
      query.minSpendUsd,
      query.spendSince,
      query.now,
      TRANSIENT_RETRY_SECS,
      MAX_ATTEMPTS,
      PERMANENT_FAILURES,
      PERMANENT_RETRY_SECS,
      query.limit,
    ]);
    return result.rows.map((row) => ({
      videoId: row.video_id,
      adAccountExternalId: row.account_external_id,
      credentialId: row.credential_id,
      spendUsd: row.spend_usd,
    }));
  }

  async findReadyBySha(sha256: string, factsVersion: number): Promise<VideoFacts | null> {
    const result = await this.pool.query<{ facts: unknown }>(FIND_BY_SHA_SQL, [sha256, factsVersion]);
    const row = result.rows[0];
    return row === undefined ? null : videoFactsSchema.parse(row.facts);
  }

  async saveReady(candidate: VideoCandidate, write: ReadyWrite): Promise<void> {
    await this.pool.query(SAVE_READY_SQL, [
      candidate.videoId,
      write.facts.facts_version,
      write.facts.model.model,
      JSON.stringify(write.facts),
      write.facts.analyzed_at,
      write.at,
      write.sha256,
    ]);
  }

  async saveFailed(candidate: VideoCandidate, error: VideoFactsFailure, at: Date): Promise<void> {
    await this.pool.query(SAVE_FAILED_SQL, [candidate.videoId, error, at]);
  }
}
