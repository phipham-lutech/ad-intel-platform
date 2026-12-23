import type { UnchangedListener, UnchangedPull } from "./ingest-pipeline";

export interface CheckedMarkerSql {
  query(text: string, values: unknown[]): Promise<unknown>;
}

// account_ref is the ad account's id for an ad platform and the app token for Adjust, so the key of the watermark
// table is matched as is. Only slots written from this very payload are marked: a slot whose last write failed or came
// from another payload keeps its age.
const MARK_CHECKED_SQL = `
UPDATE ingestion_watermarks w SET checked_at = greatest(w.checked_at, $5::timestamptz)
WHERE w.source = $1
  AND w.account_ref = coalesce(
    (SELECT a.id::text FROM ad_accounts a WHERE a.platform_code = $1 AND a.external_id = $2 LIMIT 1), $2)
  AND w.reporting_date = $3::date AND w.kind = $4 AND w.payload_sha256 = $6 AND w.status = 'ok'`;

export class PgCheckedMarker implements UnchangedListener {
  constructor(private readonly sql: CheckedMarkerSql) {}

  async unchanged(pull: UnchangedPull): Promise<void> {
    await this.sql.query(MARK_CHECKED_SQL, [
      pull.source,
      pull.accountId,
      pull.reportingDate,
      pull.kind,
      pull.checkedAt.toISOString(),
      pull.sha256,
    ]);
  }
}
