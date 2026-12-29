import { SecretUnreadableError } from "@adintel/platform-clients";
import { z } from "zod";

import type {
  CredentialRegistry,
  CredentialStatus,
  PendingWatermark,
  TiktokAccount,
  TiktokAccountDirectory,
  WatermarkStore,
} from "./ports";

export type SqlRow = Record<string, unknown>;

export interface SqlClient {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: SqlRow[]; rowCount: number | null }>;
}

// Structural on purpose: a pg Pool or PoolClient fits without the worker importing pg here.
export interface SqlPool {
  query(text: string, values?: unknown[]): Promise<{ rows: SqlRow[]; rowCount: number | null }>;
}

export function sqlClientOf(pool: SqlPool): SqlClient {
  return {
    query: async (text, values) => {
      const result = await pool.query(text, values === undefined ? undefined : [...values]);
      return { rows: result.rows, rowCount: result.rowCount };
    },
  };
}

export interface SecretReader {
  decrypt(stored: string): string;
}

export const TIKTOK_PLATFORM = "tiktok";
export const SECRET_UNREADABLE = "SECRET_UNREADABLE";
export const TIKTOK_TOKEN_INVALID = "TIKTOK_TOKEN_INVALID";

const ACCOUNT_SQL = `
SELECT a.id::text AS ad_account_id, a.timezone, (a.is_tracked AND a.platform_status <> 'inactive') AS is_tracked,
       c.id::text AS credential_id, c.status AS credential_status, c.secret_enc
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

// The job names the Ad Account by its advertiser id; the watermark is keyed on the ad_accounts uuid. A watermark that
// already exists keeps its state (an ok hour stays ok while the hot tier pulls it again); new hours become pending.
const PENDING_SQL = `
INSERT INTO ingestion_watermarks
  (source, ad_account_id, reporting_date, reporting_hour, kind, status, fx_provisional, hourly_unavailable)
SELECT $1::text, a.id, $3::date, hour, $5::text, 'pending', false, $6::boolean
FROM ad_accounts a
CROSS JOIN unnest($4::smallint[]) AS hour
WHERE a.platform_code = $1 AND a.external_id = $2
ON CONFLICT (source, account_ref, reporting_date, reporting_hour, kind) DO NOTHING`;

const accountRowSchema = z.object({
  ad_account_id: z.string(),
  timezone: z.string(),
  is_tracked: z.boolean(),
  credential_id: z.string().nullable(),
  credential_status: z.enum(["active", "error", "disabled"]).nullable(),
  secret_enc: z.string().nullable(),
});

const secretSchema = z.looseObject({ access_token: z.string() });

// CON-002 has not fixed the stored layout of a TikTok credential: the secret is read as JSON with access_token (what
// the oauth2/access_token exchange returns) or, failing that, as the bare long-lived token.
export function tiktokAccessTokenOf(plain: string): string | null {
  const text = plain.trim();
  if (text.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    const secret = secretSchema.safeParse(parsed);
    const token = secret.success ? secret.data.access_token.trim() : "";
    return token === "" ? null : token;
  }
  return text === "" ? null : text;
}

// Postgres side of the TikTok puller ports: ad_accounts + credentials for the account, credentials.status for a
// rejected token (spec 15) and ingestion_watermarks for the pending hours of a pull.
export class PgTiktokStore implements TiktokAccountDirectory, CredentialRegistry, WatermarkStore {
  constructor(
    private readonly sql: SqlClient,
    private readonly secrets: SecretReader,
  ) {}

  async find(advertiserId: string): Promise<TiktokAccount | null> {
    const result = await this.sql.query(ACCOUNT_SQL, [TIKTOK_PLATFORM, advertiserId]);
    const first = result.rows[0];
    if (first === undefined) {
      return null;
    }
    const row = accountRowSchema.parse(first);
    if (!row.is_tracked) {
      return null;
    }
    if (row.credential_id === null || row.credential_status === null || row.secret_enc === null) {
      return { timezone: row.timezone, accessToken: "", credential: null };
    }
    const credentialId = row.credential_id;
    const inactive = (status: CredentialStatus): TiktokAccount => ({
      timezone: row.timezone,
      accessToken: "",
      credential: { id: credentialId, status },
    });
    if (row.credential_status !== "active") {
      return inactive(row.credential_status);
    }
    const token = this.accessTokenOf(row.secret_enc);
    if (token.ok) {
      return { timezone: row.timezone, accessToken: token.value, credential: { id: credentialId, status: "active" } };
    }
    // A secret that cannot give a token stops every job of the account the same way a token TikTok rejects does.
    await this.markError(credentialId, token.reason);
    return inactive("error");
  }

  async markError(credentialId: string, reason: string): Promise<void> {
    await this.sql.query(MARK_CREDENTIAL_ERROR_SQL, [credentialId, reason]);
  }

  async markPending(entry: PendingWatermark): Promise<void> {
    await this.sql.query(PENDING_SQL, [
      entry.source,
      entry.accountId,
      entry.reportingDate,
      [...entry.hours],
      entry.kind,
      entry.hourlyUnavailable,
    ]);
  }

  private accessTokenOf(secretEnc: string): { ok: true; value: string } | { ok: false; reason: string } {
    let plain: string;
    try {
      plain = this.secrets.decrypt(secretEnc);
    } catch (error) {
      if (error instanceof SecretUnreadableError) {
        return { ok: false, reason: SECRET_UNREADABLE };
      }
      throw error;
    }
    const token = tiktokAccessTokenOf(plain);
    return token === null ? { ok: false, reason: TIKTOK_TOKEN_INVALID } : { ok: true, value: token };
  }
}
