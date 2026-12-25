import type { PutOffPull, RateLimitListener } from "./pull-processor";

export interface RateLimitMarkerSql {
  query(text: string, values: unknown[]): Promise<unknown>;
}

// Only today and yesterday are marked: a wait of an older pull says nothing about the hours people watch. An account
// can have several pulls waiting, so the latest time stands.
const MARK_RATE_LIMITED_SQL = `
UPDATE ad_accounts SET rate_limited_until = greatest(rate_limited_until, $3::timestamptz)
WHERE platform_code = $1 AND external_id = $2
  AND $4::date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 1`;

export class PgRateLimitMarker implements RateLimitListener {
  constructor(
    private readonly sql: RateLimitMarkerSql,
    private readonly warn: (message: string, error: unknown) => void,
  ) {}

  // The mark is only shown to people, so failing to write it must not fail the pull.
  async putOff(pull: PutOffPull): Promise<void> {
    if (pull.kind !== "delivery") return;
    try {
      await this.sql.query(MARK_RATE_LIMITED_SQL, [pull.platform, pull.accountId, pull.until.toISOString(), pull.date]);
    } catch (error) {
      this.warn("could not record the rate limit wait of an ad account", error);
    }
  }
}
