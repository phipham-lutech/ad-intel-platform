import type { AdjustCountryCoverage } from "./ports";
import type { Pool } from "pg";

// data-core writes a cohort_country watermark for every install day it stored, an empty day included, so an app token
// with a day of the range missing has not been backfilled yet, or only partly: it is asked for again until every day
// has landed.
export class PgAdjustCountryCoverage implements AdjustCountryCoverage {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async uncovered(appTokens: readonly string[], range: { from: string; to: string }): Promise<string[]> {
    if (appTokens.length === 0) {
      return [];
    }
    const result = await this.pool.query<{ token: string }>(
      `SELECT t.token
         FROM unnest($1::text[]) AS t (token)
        WHERE (
          SELECT count(DISTINCT w.reporting_date) FROM ingestion_watermarks w
           WHERE w.source = 'adjust' AND w.account_ref = t.token AND w.kind = 'cohort_country'
             AND w.status = 'ok' AND w.reporting_date BETWEEN $2::date AND $3::date) < $3::date - $2::date + 1
        ORDER BY t.token`,
      [appTokens, range.from, range.to],
    );
    return result.rows.map((row) => row.token);
  }
}
