import type { CandidateQuery, OpenRequest, RequestRecord, VideoAnalysisStore, VideoCandidate } from "./types";
import type { Pool } from "pg";

// How long a request blocks the video before it may be sent again, by outcome (contract §5 and the request rules):
// rate_limited the next hour, any other rejection (unknown_account, endpoint_missing, request_missing) a day, and a
// failed analysis a week, since Ads Management already tried the file.
export const RATE_LIMITED_RETRY_SECS = 60 * 60;
export const REJECTED_RETRY_SECS = 24 * 60 * 60;
export const FAILED_RETRY_SECS = 7 * 24 * 60 * 60;
export const POLL_AFTER_SECS = 60 * 60;

const ENDPOINT_MISSING_SQL = `
  SELECT EXISTS (
    SELECT 1 FROM video_analysis_requests
     WHERE status = 'rejected' AND reason = 'endpoint_missing' AND requested_at > $1::timestamptz
  ) AS missing`;

// Spend is the Creative's total over the window, so a video shared by two Creatives takes the higher one. The account
// is any tracked account holding the video; Ads Management fetches the file by video id.
const CANDIDATES_SQL = `
  WITH spend AS (
    SELECT a.creative_id, SUM(a.spend_usd) AS spend_usd
      FROM agg_creative_daily a
     WHERE a.reporting_date >= $2::date
     GROUP BY a.creative_id
    HAVING SUM(a.spend_usd) >= $1::numeric
  )
  SELECT pm.external_ref AS video_id, MIN(aa.external_id) AS account_external_id,
         MAX(s.spend_usd)::text AS spend_usd
    FROM spend s
    JOIN platform_media pm ON pm.creative_id = s.creative_id AND pm.platform_code = 'meta' AND pm.kind = 'video'
    JOIN ad_accounts aa ON aa.id = pm.ad_account_id
   WHERE NOT EXISTS (
           SELECT 1 FROM creative_video_facts f
            WHERE f.platform_code = 'meta' AND f.external_ref = pm.external_ref AND f.status IN ('ready', 'pending'))
     AND NOT EXISTS (
           SELECT 1 FROM video_analysis_requests r
            WHERE r.platform_code = 'meta' AND r.external_ref = pm.external_ref
              AND (r.status IN ('queued', 'already_ready', 'done')
                   OR COALESCE(r.checked_at, r.requested_at) > $3::timestamptz - make_interval(secs =>
                        CASE WHEN r.status = 'failed' THEN $5::integer
                             WHEN r.reason = 'rate_limited' THEN $4::integer
                             ELSE $6::integer END)))
   GROUP BY pm.external_ref
   ORDER BY MAX(s.spend_usd) DESC, pm.external_ref
   LIMIT $7`;

const RECORD_REQUEST_SQL = `
  INSERT INTO video_analysis_requests
    (platform_code, external_ref, ad_account_external_id, request_id, status, reason, requested_at)
  VALUES ('meta', $1, $2, $3, $4, $5, $6::timestamptz)
  ON CONFLICT (platform_code, external_ref) DO UPDATE SET
    ad_account_external_id = EXCLUDED.ad_account_external_id, request_id = EXCLUDED.request_id,
    status = EXCLUDED.status, reason = EXCLUDED.reason, attempts = video_analysis_requests.attempts + 1,
    requested_at = EXCLUDED.requested_at, checked_at = NULL`;

const DUE_POLLS_SQL = `
  SELECT external_ref AS video_id, request_id
    FROM video_analysis_requests
   WHERE platform_code = 'meta' AND status IN ('queued', 'already_ready') AND request_id IS NOT NULL
     AND COALESCE(checked_at, requested_at) <= $1::timestamptz - make_interval(secs => $2::integer)
   ORDER BY COALESCE(checked_at, requested_at), external_ref
   LIMIT $3`;

// Only an open request is updated: facts applied in the meantime may already have closed it.
const RECORD_CHECK_SQL = `
  UPDATE video_analysis_requests SET status = $3, reason = $4, checked_at = $5::timestamptz
   WHERE platform_code = 'meta' AND external_ref = $1 AND request_id = $2 AND status IN ('queued', 'already_ready')`;

export class PgVideoAnalysisStore implements VideoAnalysisStore {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async endpointMissingSince(since: Date): Promise<boolean> {
    const result = await this.pool.query<{ missing: boolean }>(ENDPOINT_MISSING_SQL, [since]);
    return result.rows[0]?.missing ?? false;
  }

  async candidates(query: CandidateQuery): Promise<VideoCandidate[]> {
    const result = await this.pool.query<{ video_id: string; account_external_id: string; spend_usd: string }>(
      CANDIDATES_SQL,
      [
        query.minSpendUsd,
        query.spendSince,
        query.now,
        RATE_LIMITED_RETRY_SECS,
        FAILED_RETRY_SECS,
        REJECTED_RETRY_SECS,
        query.limit,
      ],
    );
    return result.rows.map((row) => ({
      videoId: row.video_id,
      adAccountExternalId: row.account_external_id,
      spendUsd: row.spend_usd,
    }));
  }

  async recordRequest(candidate: VideoCandidate, record: RequestRecord, at: Date): Promise<void> {
    await this.pool.query(RECORD_REQUEST_SQL, [
      candidate.videoId,
      candidate.adAccountExternalId,
      record.requestId,
      record.status,
      record.reason,
      at,
    ]);
  }

  async duePolls(now: Date, limit: number): Promise<OpenRequest[]> {
    const result = await this.pool.query<{ video_id: string; request_id: string }>(DUE_POLLS_SQL, [
      now,
      POLL_AFTER_SECS,
      limit,
    ]);
    return result.rows.map((row) => ({ videoId: row.video_id, requestId: row.request_id }));
  }

  async recordCheck(open: OpenRequest, record: Omit<RequestRecord, "requestId">, at: Date): Promise<void> {
    await this.pool.query(RECORD_CHECK_SQL, [open.videoId, open.requestId, record.status, record.reason, at]);
  }
}
