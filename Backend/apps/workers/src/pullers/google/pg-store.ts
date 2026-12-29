import { z } from "zod";

import { GOOGLE_PLATFORM } from "./types";

import type {
  GoogleAccountRecord,
  GoogleAccountStore,
  GoogleCredentialStatus,
  PendingWatermarks,
  WatermarkWriter,
} from "./types";
import type { Pool } from "pg";

export type SqlRow = Record<string, unknown>;

export interface SqlClient {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: SqlRow[]; rowCount: number | null }>;
}

export function sqlClientOf(pool: Pick<Pool, "query">): SqlClient {
  return {
    query: async (text, values) => {
      const result = await pool.query<SqlRow>(text, values === undefined ? undefined : [...values]);
      return { rows: result.rows, rowCount: result.rowCount };
    },
  };
}

const ACCOUNT_SQL = `
SELECT a.id::text AS ad_account_id, a.external_id, a.currency, a.timezone,
       (a.is_tracked AND a.platform_status <> 'inactive') AS is_tracked,
       c.id::text AS credential_id, c.status AS credential_status, c.secret_enc, c.meta
FROM ad_accounts a
LEFT JOIN credentials c ON c.id = a.credential_id
WHERE a.platform_code = $1 AND a.external_id = $2`;

const MARK_CREDENTIAL_ERROR_SQL = `
UPDATE credentials
SET status = 'error',
    meta = meta || jsonb_build_object(
      'last_error_code', $2::text,
      'last_error', jsonb_build_object(
        'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'code', $2::text))
WHERE id = $1::uuid AND status = 'active'`;

const FX_SQL = `
SELECT 1 AS found
FROM fx_effective_rates
WHERE rate_date = $1::date AND source_currency = 'USD' AND target_currency = $2
LIMIT 1`;

// A watermark that already exists keeps its state: an ok hour stays ok while the hot tier pulls it again, and a hold or
// a retry is not reset. Only an hour with no watermark yet becomes pending.
const PENDING_SQL = `
INSERT INTO ingestion_watermarks
  (source, ad_account_id, reporting_date, reporting_hour, kind, status, fx_provisional, hourly_unavailable)
SELECT $1::text, $2::uuid, $3::date, hour, $5::text, 'pending', $6::boolean, $7::boolean
FROM unnest($4::smallint[]) AS hour
ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO NOTHING`;

const accountRowSchema = z.object({
  ad_account_id: z.string(),
  external_id: z.string(),
  currency: z.string(),
  timezone: z.string(),
  is_tracked: z.boolean(),
  credential_id: z.string().nullable(),
  credential_status: z.enum(["active", "error", "disabled"]).nullable(),
  secret_enc: z.string().nullable(),
  meta: z.record(z.string(), z.unknown()).nullable(),
});

export class PgGoogleStore implements GoogleAccountStore, WatermarkWriter {
  constructor(private readonly sql: SqlClient) {}

  async findAccount(externalId: string): Promise<GoogleAccountRecord | null> {
    const result = await this.sql.query(ACCOUNT_SQL, [GOOGLE_PLATFORM, externalId]);
    const first = result.rows[0];
    if (first === undefined) {
      return null;
    }
    const row = accountRowSchema.parse(first);
    const status: GoogleCredentialStatus | null = row.credential_status;
    const credential =
      row.credential_id === null || status === null || row.secret_enc === null
        ? null
        : { id: row.credential_id, status, secretEnc: row.secret_enc, meta: row.meta ?? {} };
    return {
      adAccountId: row.ad_account_id,
      externalId: row.external_id,
      currency: row.currency,
      timezone: row.timezone,
      isTracked: row.is_tracked,
      credential,
    };
  }

  async markCredentialError(credentialId: string, errorCode: string): Promise<void> {
    await this.sql.query(MARK_CREDENTIAL_ERROR_SQL, [credentialId, errorCode]);
  }

  async hasOfficialFxRate(currency: string, reportingDate: string): Promise<boolean> {
    const result = await this.sql.query(FX_SQL, [reportingDate, currency]);
    return result.rows.length > 0;
  }

  async markPending(input: PendingWatermarks): Promise<void> {
    await this.sql.query(PENDING_SQL, [
      GOOGLE_PLATFORM,
      input.adAccountId,
      input.reportingDate,
      [...input.hours],
      input.kind,
      input.fxProvisional,
      input.hourlyUnavailable,
    ]);
  }
}
