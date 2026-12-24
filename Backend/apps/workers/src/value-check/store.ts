import type { Comparison, Metric, StoredHour } from "./compare";
import type { WatermarkStatus } from "../scheduler/types";
import type { Pool } from "pg";

export interface StoredDay {
  timezone: string;
  hours: StoredHour[];
}

export interface PreviousCheck {
  adAccountId: string;
  date: string;
  checkedAtMs: number;
  mismatched: Metric[];
  repairs: number;
  repairedAtMs: number | null;
}

export interface CheckRecord {
  adAccountId: string;
  date: string;
  checkedAtMs: number;
  comparison: Comparison;
  repairs: number;
  repairedAtMs: number | null;
}

export interface ValueCheckStore {
  day(adAccountId: string, date: string): Promise<StoredDay | null>;
  checks(from: string, to: string): Promise<PreviousCheck[]>;
  record(check: CheckRecord): Promise<void>;
}

// Every delivery hour of the day with what the facts hold for it; an hour without facts holds zeros.
const DAY_SQL = `
SELECT a.timezone, w.reporting_hour::int AS hour, w.status, w.hourly_unavailable AS day_level,
       greatest(w.last_synced_at, w.checked_at) AS synced_at,
       coalesce(f.spend, 0)::float8 AS spend, coalesce(f.impressions, 0)::float8 AS impressions,
       coalesce(f.clicks, 0)::float8 AS clicks
FROM ad_accounts a
JOIN ingestion_watermarks w ON w.ad_account_id = a.id AND w.source = a.platform_code AND w.kind = 'delivery'
  AND w.reporting_date = $2::date
LEFT JOIN (
  SELECT f.reporting_hour, sum(f.spend_original) AS spend, sum(f.impressions) AS impressions,
         sum(f.all_clicks) AS clicks
  FROM fact_delivery_hourly f JOIN campaigns c ON c.id = f.campaign_id
  WHERE f.reporting_date = $2::date AND c.ad_account_id = $1::uuid
  GROUP BY f.reporting_hour
) f ON f.reporting_hour = w.reporting_hour
WHERE a.id = $1::uuid`;

const CHECKS_SQL = `
SELECT ad_account_id, reporting_date::text AS date, checked_at, mismatched, repairs, repaired_at
FROM delivery_value_checks WHERE reporting_date BETWEEN $1::date AND $2::date`;

const RECORD_SQL = `
INSERT INTO delivery_value_checks
  (ad_account_id, reporting_date, checked_at, mismatched, platform_totals, stored_totals, repairs, repaired_at)
VALUES ($1::uuid, $2::date, $3, $4::text[], $5::jsonb, $6::jsonb, $7, $8)
ON CONFLICT (ad_account_id, reporting_date) DO UPDATE
SET checked_at = excluded.checked_at, mismatched = excluded.mismatched, platform_totals = excluded.platform_totals,
    stored_totals = excluded.stored_totals, repairs = excluded.repairs, repaired_at = excluded.repaired_at
WHERE delivery_value_checks.checked_at <= excluded.checked_at`;

export class PgValueCheckStore implements ValueCheckStore {
  constructor(private readonly pool: Pool) {}

  async day(adAccountId: string, date: string): Promise<StoredDay | null> {
    const { rows } = await this.pool.query<{
      timezone: string;
      hour: number;
      status: WatermarkStatus;
      day_level: boolean;
      synced_at: Date | null;
      spend: number;
      impressions: number;
      clicks: number;
    }>(DAY_SQL, [adAccountId, date]);
    const [first] = rows;
    if (first === undefined) return null;
    return {
      timezone: first.timezone,
      hours: rows.map((row) => ({
        hour: row.hour,
        status: row.status,
        dayLevel: row.day_level,
        syncedAtMs: row.synced_at?.getTime() ?? null,
        spend: row.spend,
        impressions: row.impressions,
        clicks: row.clicks,
      })),
    };
  }

  async checks(from: string, to: string): Promise<PreviousCheck[]> {
    const { rows } = await this.pool.query<{
      ad_account_id: string;
      date: string;
      checked_at: Date;
      mismatched: Metric[];
      repairs: number;
      repaired_at: Date | null;
    }>(CHECKS_SQL, [from, to]);
    return rows.map((row) => ({
      adAccountId: row.ad_account_id,
      date: row.date,
      checkedAtMs: row.checked_at.getTime(),
      mismatched: row.mismatched,
      repairs: row.repairs,
      repairedAtMs: row.repaired_at?.getTime() ?? null,
    }));
  }

  async record(check: CheckRecord): Promise<void> {
    await this.pool.query(RECORD_SQL, [
      check.adAccountId,
      check.date,
      new Date(check.checkedAtMs),
      check.comparison.mismatched,
      JSON.stringify(check.comparison.platform),
      JSON.stringify(check.comparison.stored),
      check.repairs,
      check.repairedAtMs === null ? null : new Date(check.repairedAtMs),
    ]);
  }
}
